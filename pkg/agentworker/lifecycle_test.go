// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentworker

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/agentmsg"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/brainstormcheck"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/jobs"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

type delivery struct{ blockId, text string }

// lifeFakes stands in for the processes: a block's shell runs while the test says so and its block is armed, so a
// stop the code makes reads as a stopped process.
type lifeFakes struct {
	running   map[string]bool
	delivered []delivery
	now       time.Time
}

func fakeLife(t *testing.T) *lifeFakes {
	t.Helper()
	f := &lifeFakes{running: map[string]bool{}, now: time.Now()}
	prevRunning, prevDeliver, prevNow, prevSleep, prevGo := shellRunning, deliverNotice, now, sleep, goSettle
	shellRunning = func(blockId string) bool { return f.running[blockId] && armed(t, blockId) }
	deliverNotice = func(blockId, text string) { f.delivered = append(f.delivered, delivery{blockId, text}) }
	now = func() time.Time { return f.now }
	sleep = func(d time.Duration) { f.now = f.now.Add(d) }
	goSettle = func(settle func()) { settle() }
	t.Cleanup(func() {
		shellRunning, deliverNotice, now, sleep, goSettle = prevRunning, prevDeliver, prevNow, prevSleep, prevGo
	})
	return f
}

func armed(t *testing.T, blockId string) bool {
	t.Helper()
	return blockMeta(t, blockId).GetString(waveobj.MetaKey_Controller, "") != ""
}

func blockMeta(t *testing.T, blockId string) waveobj.MetaMapType {
	t.Helper()
	b, err := wstore.DBMustGet[*waveobj.Block](context.Background(), blockId)
	if err != nil {
		t.Fatal(err)
	}
	return b.Meta
}

// agent seeds a running agent tab: a worker of parentTab, or a top-level agent when parentTab is "".
func (f *lifeFakes) agent(t *testing.T, parentTab string, owed bool) (tabId, blockId string) {
	t.Helper()
	tabMeta := waveobj.MetaMapType{metaTabHarness: "claude"}
	if parentTab != "" {
		tabMeta[MetaParentTab] = parentTab
	}
	tabId, blockId = seedWorker(t, tabMeta, waveobj.MetaMapType{
		waveobj.MetaKey_Controller: blockcontroller.BlockController_Cmd,
		MetaNoticeOwed:             owed,
	})
	f.running[blockId] = true
	return tabId, blockId
}

// report publishes a status and hands it to NoteStatus, as publishEvent does.
func (f *lifeFakes) report(t *testing.T, blockId, state, hook string) {
	t.Helper()
	f.reportAt(t, blockId, state, hook, f.now)
}

func (f *lifeFakes) reportAt(t *testing.T, blockId, state, hook string, at time.Time) {
	t.Helper()
	ev := blockcontroller.AgentStatusEvent(blockId, state, "claude", at.UnixMilli())
	data := ev.Data.(baseds.AgentStatusData)
	data.Hook = hook
	ev.Data = data
	wps.Broker.Publish(ev)
	NoteStatus(context.Background(), &data)
}

func (f *lifeFakes) deliveredTo(blockId string) []string {
	var out []string
	for _, d := range f.delivered {
		if d.blockId == blockId {
			out = append(out, d.text)
		}
	}
	return out
}

func tabExists(t *testing.T, tabId string) bool {
	t.Helper()
	tab, err := wstore.DBGet[*waveobj.Tab](context.Background(), tabId)
	if err != nil {
		t.Fatal(err)
	}
	return tab != nil
}

func TestIdleWorkerNotifiesItsRunningParentOnceThenStops(t *testing.T) {
	f := fakeLife(t)
	updates := recordBlockUpdates(t)
	parentTab, parentBlock := f.agent(t, "", false)
	workerTab, workerBlock := f.agent(t, parentTab, true)

	f.report(t, workerBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
	f.report(t, workerBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop)

	got := f.deliveredTo(parentBlock)
	if len(got) != 1 || len(f.delivered) != 1 {
		t.Fatalf("delivered %+v, want exactly one notice to the parent's block", f.delivered)
	}
	if !agentmsg.IsAgentMessage(got[0]) || !strings.Contains(got[0], workerTab) {
		t.Errorf("notice %q is not an agent message naming the worker's tab", got[0])
	}
	if armed(t, workerBlock) {
		t.Error("the notified worker is still armed")
	}
	if c, heard := updates.controller(workerBlock); !heard || c != "" {
		t.Errorf("the frontend last heard controller %q (heard %v), want the stop broadcast", c, heard)
	}
	if !tabExists(t, workerTab) {
		t.Error("the stopped worker's tab is gone")
	}
	if blockMeta(t, workerBlock).GetBool(MetaNoticeOwed, false) {
		t.Error("the delivered notice is still owed")
	}
}

// appendAnswer writes a claude answer recorded at `at` to the transcript.
func appendAnswer(t *testing.T, path string, at time.Time) {
	t.Helper()
	appendAnswerText(t, path, at, "PONG")
}

func appendAnswerText(t *testing.T, path string, at time.Time, text string) {
	t.Helper()
	appendLine(t, path, fmt.Sprintf(`{"type":"assistant","timestamp":%q,"message":{"role":"assistant","content":[{"type":"text","text":%q}]}}`,
		at.UTC().Format(time.RFC3339Nano), text))
}

// appendShellTask writes the start of a claude background shell task, and appendShellTaskEnd its finish notification.
func appendShellTask(t *testing.T, path, taskId string) {
	t.Helper()
	appendLine(t, path, fmt.Sprintf(`{"type":"user","toolUseResult":{"backgroundTaskId":%q},"message":{"role":"user","content":[{"type":"tool_result","tool_use_id":"tu"}]}}`, taskId))
}

func appendShellTaskEnd(t *testing.T, path, taskId string) {
	t.Helper()
	appendLine(t, path, fmt.Sprintf(`{"type":"queue-operation","operation":"enqueue","content":"<task-notification><task-id>%s</task-id><status>completed</status></task-notification>"}`, taskId))
}

func appendLine(t *testing.T, path, line string) {
	t.Helper()
	f, err := os.OpenFile(path, os.O_APPEND|os.O_CREATE|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	if _, err := f.WriteString(line + "\n"); err != nil {
		t.Fatal(err)
	}
}

// workerTranscript gives a worker block a transcript file, as its hooks report one.
func workerTranscript(t *testing.T, blockId string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "worker.jsonl")
	if err := setBlockMeta(context.Background(), blockId, waveobj.MetaKey_AgentTranscriptPath, path); err != nil {
		t.Fatal(err)
	}
	return path
}

// blockUpdates records the blocks the store broadcasts to the frontend.
type blockUpdates struct {
	mu     sync.Mutex
	blocks map[string]*waveobj.Block
}

func (r *blockUpdates) SendEvent(_ string, ev wps.WaveEvent) {
	u, ok := ev.Data.(waveobj.WaveObjUpdate)
	if !ok {
		return
	}
	if b, ok := u.Obj.(*waveobj.Block); ok {
		r.mu.Lock()
		defer r.mu.Unlock()
		r.blocks[b.OID] = b
	}
}

// controller is the block controller the frontend last heard for the block, and false when it heard nothing.
func (r *blockUpdates) controller(blockId string) (string, bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	b, ok := r.blocks[blockId]
	if !ok {
		return "", false
	}
	return b.Meta.GetString(waveobj.MetaKey_Controller, ""), true
}

func recordBlockUpdates(t *testing.T) *blockUpdates {
	t.Helper()
	const route = "agentworker-test"
	rec := &blockUpdates{blocks: map[string]*waveobj.Block{}}
	prev := wps.Broker.GetClient()
	wps.Broker.SetClient(rec)
	wps.Broker.Subscribe(route, wps.SubscriptionRequest{Event: wps.Event_WaveObjUpdate, AllScopes: true})
	t.Cleanup(func() {
		wps.Broker.UnsubscribeAll(route)
		wps.Broker.SetClient(prev)
	})
	return rec
}

// backgroundWork is one kind of work a worker leaves running past its turn's end, whose finish opens a turn: a claude
// background shell task in its transcript, or a brainstorm session Arc runs for it, recorded on its tab.
type backgroundWork struct {
	name          string
	start, finish func(t *testing.T, tabId, transcript string)
}

func brainstormSessionWork(name, stateKey string) backgroundWork {
	set := func(state string) func(t *testing.T, tabId, transcript string) {
		return func(t *testing.T, tabId, _ string) {
			t.Helper()
			oref := waveobj.MakeORef(waveobj.OType_Tab, tabId)
			if _, err := wstore.UpdateObjectMeta(context.Background(), oref, waveobj.MetaMapType{stateKey: state}, false); err != nil {
				t.Fatal(err)
			}
		}
	}
	return backgroundWork{name, set(brainstormcheck.StateReading), set("answered")}
}

var backgroundWorks = []backgroundWork{
	{"a shell task",
		func(t *testing.T, _, transcript string) { appendShellTask(t, transcript, "b1") },
		func(t *testing.T, _, transcript string) { appendShellTaskEnd(t, transcript, "b1") }},
	// the brainstorm skill ends its turn while either reads (live 2026-12-04: a stopped worker lost the judge's line)
	brainstormSessionWork("a brainstorm judge", waveobj.MetaKey_BrainstormJudgeState),
	brainstormSessionWork("a builder check", waveobj.MetaKey_BrainstormCheckState),
}

// a stop kills the worker's background tasks, and a stopped worker cannot take a brainstorm session's line, so a
// worker whose turn ended waiting on either stays running and is not settled until the turn the finish opens ends,
// whether or not that turn reports working
func TestWorkerStandingByOnBackgroundWorkSettlesAfterTheTurnItsFinishOpens(t *testing.T) {
	for _, work := range backgroundWorks {
		for _, reportsWorking := range []bool{true, false} {
			t.Run(fmt.Sprintf("%s, the finish's turn reports working: %v", work.name, reportsWorking), func(t *testing.T) {
				f := fakeLife(t)
				parentTab, parentBlock := f.agent(t, "", false)
				workerTab, workerBlock := f.agent(t, parentTab, true)
				transcript := workerTranscript(t, workerBlock)
				work.start(t, workerTab, transcript)
				appendAnswer(t, transcript, f.now)

				f.report(t, workerBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
				f.report(t, workerBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop)
				if len(f.delivered) != 0 || !armed(t, workerBlock) {
					t.Fatalf("delivered %+v, armed %v: want a worker whose background work runs left running", f.delivered, armed(t, workerBlock))
				}
				f.now = f.now.Add(time.Minute)
				work.finish(t, workerTab, transcript)
				appendAnswer(t, transcript, f.now)
				if reportsWorking {
					f.report(t, workerBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
				}
				f.report(t, workerBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop)
				if got := f.deliveredTo(parentBlock); len(got) != 1 || !strings.Contains(got[0], workerTab) || armed(t, workerBlock) {
					t.Fatalf("delivered %+v, armed %v: want the notice once and the worker stopped", f.delivered, armed(t, workerBlock))
				}
			})
		}
	}
}

// a builder check that fails sends its worker no line, so no turn ends the stand-by: the failure itself settles it
func TestWorkerStandingByOnBackgroundWorkThatEndsSilentlySettlesAtOnce(t *testing.T) {
	f := fakeLife(t)
	parentTab, parentBlock := f.agent(t, "", false)
	workerTab, workerBlock := f.agent(t, parentTab, true)
	transcript := workerTranscript(t, workerBlock)
	work := brainstormSessionWork("a builder check", waveobj.MetaKey_BrainstormCheckState)
	work.start(t, workerTab, transcript)
	appendAnswer(t, transcript, f.now)
	f.report(t, workerBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
	f.report(t, workerBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop)

	ctx := context.Background()
	oref := waveobj.MakeORef(waveobj.OType_Tab, workerTab)
	if _, err := wstore.UpdateObjectMeta(ctx, oref, waveobj.MetaMapType{waveobj.MetaKey_BrainstormCheckState: "failed"}, false); err != nil {
		t.Fatal(err)
	}
	BackgroundEndedSilently(ctx, workerTab)
	if got := f.deliveredTo(parentBlock); len(got) != 1 || armed(t, workerBlock) {
		t.Fatalf("delivered %+v, armed %v: want the notice once and the worker stopped", f.delivered, armed(t, workerBlock))
	}
}

// a worker that ends its turn polling a job that runs elsewhere for hours stands by on that poll: past its prompt
// cache's lifetime its parent hears so once and may close it, which stops the poll (live 2026-12-11: a conductor's
// worker stood by 1h45 on a remote bench and its close was refused)
func TestWorkerStandingByPastItsCacheTellsItsParentOnceAndMayBeClosed(t *testing.T) {
	f := fakeLife(t)
	ctx := context.Background()
	parentTab, parentBlock := f.agent(t, "", false)
	workerTab, workerBlock := f.agent(t, parentTab, true)
	if err := wstore.DBInsert(ctx, &waveobj.Workspace{OID: uuid.NewString(), TabIds: []string{parentTab, workerTab}}); err != nil {
		t.Fatal(err)
	}
	transcript := workerTranscript(t, workerBlock)
	appendShellTask(t, transcript, "b1")
	appendAnswer(t, transcript, f.now)
	f.report(t, workerBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
	f.report(t, workerBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop)

	f.now = f.now.Add(orchestrate.WorkerCacheTTL - time.Second)
	sweepIdle(ctx)
	if len(f.delivered) != 0 {
		t.Fatalf("delivered %+v within the cache's lifetime", f.delivered)
	}
	if err := CloseWorker(ctx, workerTab); err == nil {
		t.Fatal("closed a standing-by worker its parent was not told of")
	}

	f.now = f.now.Add(time.Second)
	sweepIdle(ctx)
	sweepIdle(ctx)
	want := []string{agentmsg.WorkerStandingByNotice("", workerTab, nil)}
	if got := f.deliveredTo(parentBlock); !slices.Equal(got, want) {
		t.Fatalf("delivered %q, want the stand-by notice once", got)
	}
	if !armed(t, workerBlock) || !blockMeta(t, workerBlock).GetBool(MetaNoticeOwed, false) {
		t.Fatal("the stand-by notice stopped the worker or dropped its owed notice")
	}

	if err := CloseWorker(ctx, workerTab); err != nil {
		t.Fatalf("CloseWorker: %v", err)
	}
	if tabExists(t, workerTab) {
		t.Error("the closed worker's tab is kept")
	}
}

// the stand-by notice leaves the usual one owed: a parent that keeps the worker hears when its task ends
func TestWorkerToldStandingByStillNotifiesWhenItsTaskEnds(t *testing.T) {
	f := fakeLife(t)
	parentTab, parentBlock := f.agent(t, "", false)
	workerTab, workerBlock := f.agent(t, parentTab, true)
	transcript := workerTranscript(t, workerBlock)
	appendShellTask(t, transcript, "b1")
	appendAnswer(t, transcript, f.now)
	f.report(t, workerBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
	f.report(t, workerBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop)
	f.now = f.now.Add(orchestrate.WorkerCacheTTL)
	sweepIdle(context.Background())

	appendShellTaskEnd(t, transcript, "b1")
	appendAnswer(t, transcript, f.now)
	f.report(t, workerBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop)

	want := []string{agentmsg.WorkerStandingByNotice("", workerTab, nil), agentmsg.WorkerNotice("", workerTab, nil)}
	if got := f.deliveredTo(parentBlock); !slices.Equal(got, want) || armed(t, workerBlock) {
		t.Fatalf("delivered %q, armed %v: want the stand-by notice, then the usual one and the worker stopped", got, armed(t, workerBlock))
	}
}

// claude writes the answer after its Stop hooks run, so the notice and the stop wait until the transcript holds it
func TestNoticeWaitsForTheTurnsAnswerInTheTranscript(t *testing.T) {
	stop := func(t *testing.T, tabId, _ string) {
		if err := StopWorker(context.Background(), tabId); err != nil {
			t.Fatal(err)
		}
	}
	crash := func(_ *testing.T, tabId, blockId string) { jarvis.AgentExitHook(context.Background(), tabId, blockId) }
	tests := []struct {
		name string
		// earlier: the transcript already holds an answer from before the turn
		earlier bool
		// narrated: the turn said a line before a tool call, as claude does, before its answer
		narrated bool
		// cutOff, when set, ends the worker's process mid-turn after that turn wrote an answer; it then resumes
		cutOff func(t *testing.T, tabId, blockId string)
		// landsAfter: the polls before the turn's answer is written, -1 for never
		landsAfter int
	}{
		{"the answer lands after the stop hook", false, false, nil, 3},
		{"an earlier turn's answer is not this turn's", true, false, nil, 3},
		{"no answer ever lands", false, false, nil, -1},
		{"a line said before a tool call is not the turn's answer", false, true, nil, 3},
		{"a turn stopped mid-way is not the resumed turn", false, false, stop, 3},
		{"a turn whose process died mid-way is not the resumed turn", false, false, crash, 3},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			f := fakeLife(t)
			parentTab, parentBlock := f.agent(t, "", false)
			workerTab, workerBlock := f.agent(t, parentTab, true)
			transcript := filepath.Join(t.TempDir(), "worker.jsonl")
			if err := setBlockMeta(context.Background(), workerBlock, waveobj.MetaKey_AgentTranscriptPath, transcript); err != nil {
				t.Fatal(err)
			}
			if tt.earlier {
				appendAnswer(t, transcript, f.now.Add(-time.Minute))
			}
			if tt.narrated {
				appendAnswerText(t, transcript, f.now, "I'll run the tests.")
				appendLine(t, transcript, fmt.Sprintf(`{"type":"assistant","timestamp":%q,"message":{"role":"assistant","content":[{"type":"tool_use","id":"toolu_1","name":"Bash","input":{}}]}}`,
					f.now.UTC().Format(time.RFC3339Nano)))
			}
			if tt.cutOff != nil {
				f.reportAt(t, workerBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit, f.now.Add(-10*time.Minute))
				appendAnswer(t, transcript, f.now.Add(-9*time.Minute))
				tt.cutOff(t, workerTab, workerBlock)
				f.delivered = nil
				// the parent's message resumes it and owes its notice again, as wsh agents send does
				resumed := waveobj.MetaMapType{waveobj.MetaKey_Controller: blockcontroller.BlockController_Cmd, MetaNoticeOwed: true}
				if _, err := wstore.UpdateObjectMeta(context.Background(), waveobj.MakeORef(waveobj.OType_Block, workerBlock), resumed, false); err != nil {
					t.Fatal(err)
				}
			}
			polls := 0
			sleep = func(d time.Duration) {
				if len(f.delivered) != 0 {
					t.Fatal("notified before the turn's answer was written")
				}
				f.now = f.now.Add(d)
				if polls++; polls == tt.landsAfter {
					appendAnswer(t, transcript, f.now)
				}
			}
			start := f.now

			f.report(t, workerBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
			f.report(t, workerBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop)

			if len(f.deliveredTo(parentBlock)) != 1 || armed(t, workerBlock) {
				t.Fatalf("delivered %+v, armed %v: want one notice and a stopped worker", f.delivered, armed(t, workerBlock))
			}
			if tt.landsAfter > 0 && polls != tt.landsAfter {
				t.Errorf("polled %d times, want to stop polling once the answer landed after %d", polls, tt.landsAfter)
			}
			if tt.landsAfter < 0 && f.now.Sub(start) < answerWait {
				t.Errorf("notified after %v with no answer, want the full %v wait", f.now.Sub(start), answerWait)
			}
		})
	}
}

func TestTurnsThatOweNoNoticeDeliverNothing(t *testing.T) {
	type status struct{ state, hook string }
	tests := []struct {
		name     string
		owed     bool
		statuses []status
	}{
		{"a turn the user typed", false, []status{{baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit}, {baseds.AgentState_Idle, baseds.AgentHook_Stop}}},
		{"an asking worker", true, []status{{baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit}, {baseds.AgentState_Asking, ""}}},
		// claude reports its launch's SessionStart, and pi its session_start, as idle before the first turn opens
		{"the launch's idle before the first turn", true, []status{{baseds.AgentState_Idle, baseds.AgentHook_SessionStart}, {baseds.AgentState_Idle, ""}}},
		{"a mid-turn compaction's session start", true, []status{{baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit}, {baseds.AgentState_Idle, baseds.AgentHook_SessionStart}}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			f := fakeLife(t)
			parentTab, _ := f.agent(t, "", false)
			_, workerBlock := f.agent(t, parentTab, tt.owed)
			for _, s := range tt.statuses {
				f.report(t, workerBlock, s.state, s.hook)
			}
			if len(f.delivered) != 0 {
				t.Errorf("delivered %+v, want nothing", f.delivered)
			}
			if !armed(t, workerBlock) {
				t.Error("the worker was stopped")
			}
		})
	}
}

func TestNoticeHeldForAParentWithNoProcessIsDeliveredOnceWhenItRuns(t *testing.T) {
	f := fakeLife(t)
	parentTab, parentBlock := f.agent(t, "", false)
	f.running[parentBlock] = false
	workerTab, workerBlock := f.agent(t, parentTab, true)

	f.report(t, workerBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
	f.report(t, workerBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop)
	if len(f.delivered) != 0 {
		t.Fatalf("delivered %+v to a parent with no process", f.delivered)
	}
	if !blockMeta(t, workerBlock).GetBool(MetaNoticeHeld, false) {
		t.Fatal("the notice is not held")
	}

	f.running[parentBlock] = true
	f.report(t, parentBlock, baseds.AgentState_Idle, baseds.AgentHook_SessionStart)
	f.report(t, parentBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)

	got := f.deliveredTo(parentBlock)
	if len(got) != 1 || !strings.Contains(got[0], workerTab) {
		t.Fatalf("delivered %+v, want the held notice once", f.delivered)
	}
	if blockMeta(t, workerBlock).GetBool(MetaNoticeHeld, false) {
		t.Error("the delivered notice is still held")
	}
	if armed(t, workerBlock) {
		t.Error("the worker is still armed after its held notice went out")
	}
}

// a conductor's worker that settles is heard ended once, with its outcome and its turn's whole answer
func TestConductorsWorkerSettlingIsHeardEnded(t *testing.T) {
	const running, noProcess, gone, owed = "running", "with no process", "gone", "gone, its initiative live"
	const answer = "Fixed the parser.\nThe details follow."
	cases := []struct {
		name, parent string
		stamped      bool
		want         string
	}{
		{"its notice delivered", running, true, "done|" + answer},
		{"its notice held", noProcess, true, "done|" + answer},
		{"its parent gone", gone, true, "orphaned|" + answer},
		{"its parent gone, its notice owed to the initiative", owed, true, "done|" + answer},
		{"no conductor's worker, its parent gone", owed, false, ""},
		{"not a conductor's worker", running, false, ""},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := fakeLife(t)
			var got []string
			prev := WorkerEnded
			WorkerEnded = func(_ context.Context, tab *waveobj.Tab, outcome, answer string) {
				got = append(got, outcome+"|"+answer)
			}
			t.Cleanup(func() { WorkerEnded = prev })
			fakeInitiative(t, c.parent == owed)
			parentTab := uuid.NewString()
			if c.parent != gone && c.parent != owed {
				var parentBlock string
				parentTab, parentBlock = f.agent(t, "", false)
				f.running[parentBlock] = c.parent == running
			}
			workerTab, workerBlock := f.agent(t, parentTab, true)
			if c.stamped {
				if _, err := wstore.UpdateObjectMeta(context.Background(), waveobj.MakeORef(waveobj.OType_Tab, workerTab), waveobj.MetaMapType{MetaWorkerInitiative: "effort:eff-1"}, false); err != nil {
					t.Fatal(err)
				}
			}
			transcript := workerTranscript(t, workerBlock)

			f.report(t, workerBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
			appendAnswerText(t, transcript, f.now, answer)
			f.report(t, workerBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop)

			var want []string
			if c.want != "" {
				want = []string{c.want}
			}
			if !slices.Equal(got, want) {
				t.Fatalf("heard %q, want %q", got, want)
			}
			raised := c.parent == gone || (c.parent == owed && !c.stamped)
			if _, _, marked := orphanMark(t, workerTab); marked != raised {
				t.Errorf("marked orphaned %v, want %v", marked, raised)
			}
		})
	}
}

// a parent that takes a notice (a conductor, which owes it and restarts for it or types it once its session takes
// text) gets it instead of a hold or a typed notice, running or not
func TestNoticeForAParentThatTakesItIsNotHeld(t *testing.T) {
	for _, running := range []bool{false, true} {
		t.Run(fmt.Sprintf("running %v", running), func(t *testing.T) {
			f := fakeLife(t)
			parentTab, parentBlock := f.agent(t, "", false)
			f.running[parentBlock] = running
			workerTab, workerBlock := f.agent(t, parentTab, true)
			type taken struct{ parentTab, notice string }
			var got []taken
			prev := ConductorNotice
			ConductorNotice = func(_ context.Context, tabId, notice string) bool {
				got = append(got, taken{tabId, notice})
				return true
			}
			t.Cleanup(func() { ConductorNotice = prev })

			f.report(t, workerBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
			f.report(t, workerBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop)

			if len(got) != 1 || got[0].parentTab != parentTab || got[0].notice != agentmsg.WorkerNotice("", workerTab, nil) {
				t.Fatalf("taken %+v, want the worker's notice once for its parent %s", got, parentTab)
			}
			if len(f.delivered) != 0 {
				t.Errorf("typed %+v as well as the taken notice", f.delivered)
			}
			if blockMeta(t, workerBlock).GetBool(MetaNoticeHeld, false) || armed(t, workerBlock) {
				t.Error("a taken notice is not held, and the worker stops as after a delivery")
			}
		})
	}
}

// a parent with a permission prompt or question open and no mod stream would have a typed notice's Enter answer it,
// so the notice is held, also through the parent's further reports, until it works again
func TestNoticeWaitsOutAParentsOpenPrompt(t *testing.T) {
	cases := []struct {
		name string
		open func(t *testing.T, f *lifeFakes, parentBlock string)
	}{
		{"a permission prompt", func(t *testing.T, f *lifeFakes, parentBlock string) {
			f.report(t, parentBlock, baseds.AgentState_Waiting, baseds.AgentHook_Notification)
		}},
		{"a question", func(t *testing.T, f *lifeFakes, parentBlock string) {
			oref := waveobj.MakeORef(waveobj.OType_Block, parentBlock).String()
			agentask.GlobalRegistry.Set(oref, agentask.PendingAsk{})
			t.Cleanup(func() { agentask.GlobalRegistry.Drop(oref) })
		}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := fakeLife(t)
			parentTab, parentBlock := f.agent(t, "", false)
			workerTab, workerBlock := f.agent(t, parentTab, true)
			f.report(t, parentBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
			c.open(t, f, parentBlock)

			f.report(t, workerBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
			f.report(t, workerBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop)
			c.open(t, f, parentBlock)
			if len(f.delivered) != 0 {
				t.Fatalf("typed %+v into a parent with a prompt open", f.delivered)
			}
			if !blockMeta(t, workerBlock).GetBool(MetaNoticeHeld, false) {
				t.Fatal("the notice is not held")
			}

			agentask.GlobalRegistry.Drop(waveobj.MakeORef(waveobj.OType_Block, parentBlock).String())
			f.report(t, parentBlock, baseds.AgentState_Working, baseds.AgentHook_PostToolUse)

			if got := f.deliveredTo(parentBlock); len(got) != 1 || !strings.Contains(got[0], workerTab) {
				t.Fatalf("delivered %+v, want the held notice once", f.delivered)
			}
			if blockMeta(t, workerBlock).GetBool(MetaNoticeHeld, false) || armed(t, workerBlock) {
				t.Error("the delivered notice is still held, or its worker still runs")
			}
		})
	}
}

func TestWorkerWithARunningWorkerNotifiesAfterTheChildsNoticeTurn(t *testing.T) {
	f := fakeLife(t)
	parentTab, parentBlock := f.agent(t, "", false)
	midTab, midBlock := f.agent(t, parentTab, true)
	_, childBlock := f.agent(t, midTab, true)

	f.report(t, midBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
	f.report(t, midBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop)
	if len(f.delivered) != 0 || !armed(t, midBlock) {
		t.Fatalf("a worker with a running worker of its own notified (%+v) or stopped", f.delivered)
	}

	f.report(t, childBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
	f.report(t, childBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop)
	if len(f.deliveredTo(midBlock)) != 1 || len(f.deliveredTo(parentBlock)) != 0 {
		t.Fatalf("delivered %+v, want only the child's notice, to its parent", f.delivered)
	}
	if !armed(t, midBlock) {
		t.Fatal("the worker was stopped with its child's notice still to answer")
	}

	f.report(t, midBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
	f.report(t, midBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop)
	if got := f.deliveredTo(parentBlock); len(got) != 1 || !strings.Contains(got[0], midTab) {
		t.Fatalf("delivered %+v, want the worker's own notice once its child had stopped", f.delivered)
	}
	if armed(t, midBlock) {
		t.Error("the worker is still armed after its notice")
	}
}

func TestWorkerNotifiesWhenItsLastRunningWorkerStopsWithoutANotice(t *testing.T) {
	f := fakeLife(t)
	parentTab, parentBlock := f.agent(t, "", false)
	midTab, midBlock := f.agent(t, parentTab, true)
	childTab, _ := f.agent(t, midTab, false)

	f.report(t, midBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
	f.report(t, midBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop)
	if err := StopWorker(context.Background(), childTab); err != nil {
		t.Fatal(err)
	}

	if got := f.deliveredTo(parentBlock); len(got) != 1 || !strings.Contains(got[0], midTab) {
		t.Fatalf("delivered %+v, want the idle worker's notice once its last worker stopped", f.delivered)
	}
	if armed(t, midBlock) {
		t.Error("the worker is still armed after its notice")
	}
}

func TestIdleSweepStopsAWorkerIdleFiveMinutes(t *testing.T) {
	f := fakeLife(t)
	parentTab, _ := f.agent(t, "", false)
	_, fiveBlock := f.agent(t, parentTab, false)
	_, fourBlock := f.agent(t, parentTab, false)
	_, taskBlock := f.agent(t, parentTab, false)
	appendShellTask(t, workerTranscript(t, taskBlock), "b1")
	f.reportAt(t, fiveBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop, f.now.Add(-5*time.Minute))
	f.reportAt(t, fourBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop, f.now.Add(-4*time.Minute))
	f.reportAt(t, taskBlock, baseds.AgentState_Idle, baseds.AgentHook_Stop, f.now.Add(-5*time.Minute))

	sweepIdle(context.Background())

	if armed(t, fiveBlock) {
		t.Error("a worker idle 5 minutes with nothing owed is still armed")
	}
	if !armed(t, fourBlock) {
		t.Error("a worker idle 4 minutes was stopped")
	}
	if !armed(t, taskBlock) {
		t.Error("a worker idle 5 minutes with a background task running was stopped, killing the task")
	}
}

func TestStoppedSweepClosesOnlyAWorkerStoppedAnHourWithNothingLeft(t *testing.T) {
	cases := []struct {
		name      string
		age       time.Duration
		blockMeta waveobj.MetaMapType
		tabMeta   waveobj.MetaMapType
		child     bool
		viewed    bool          // the tab the Agent surface shows
		finished  bool          // its parent settled the work it was started for
		byParent  bool          // its parent closes it with CloseWorker instead of waiting for the sweep
		job       string        // "running" or "ended": a plain job it started
		owing     bool          // its initiative still owes its notice to its next conductor
		adopted   time.Duration // how long ago a new conductor took it over, 0 for never
		closed    bool
	}{
		{name: "stopped an hour", age: stoppedTabTTL, closed: true},
		{name: "stopped under an hour", age: stoppedTabTTL - time.Minute},
		{name: "armed", age: stoppedTabTTL, blockMeta: waveobj.MetaMapType{waveobj.MetaKey_Controller: blockcontroller.BlockController_Cmd}},
		{name: "notice owed", age: stoppedTabTTL, blockMeta: waveobj.MetaMapType{MetaNoticeOwed: true}},
		{name: "notice held", age: stoppedTabTTL, blockMeta: waveobj.MetaMapType{MetaNoticeHeld: true}},
		{name: "orphan answer unread", age: stoppedTabTTL, tabMeta: waveobj.MetaMapType{jarvis.MetaWorkerOrphaned: 1}},
		{name: "has a worker of its own", age: stoppedTabTTL, child: true},
		{name: "the viewed tab", age: stoppedTabTTL, viewed: true},
		{name: "work finished, stopped a minute", age: time.Minute, finished: true, closed: true},
		{name: "work finished, notice owed", age: time.Minute, finished: true, blockMeta: waveobj.MetaMapType{MetaNoticeOwed: true}},
		{name: "closed by its parent, stopped a minute", age: time.Minute, byParent: true, closed: true},
		{name: "closed by its parent, armed", age: time.Minute, byParent: true, blockMeta: waveobj.MetaMapType{waveobj.MetaKey_Controller: blockcontroller.BlockController_Cmd}},
		{name: "closed by its parent, notice owed", age: time.Minute, byParent: true, blockMeta: waveobj.MetaMapType{MetaNoticeOwed: true}},
		{name: "closed by its parent, notice held", age: time.Minute, byParent: true, blockMeta: waveobj.MetaMapType{MetaNoticeHeld: true}},
		{name: "closed by its parent, orphan answer unread", age: time.Minute, byParent: true, tabMeta: waveobj.MetaMapType{jarvis.MetaWorkerOrphaned: 1}},
		{name: "closed by its parent, has a worker of its own", age: time.Minute, byParent: true, child: true},
		{name: "closed by its parent, the viewed tab", age: time.Minute, byParent: true, viewed: true},
		{name: "a job it started runs", age: stoppedTabTTL, job: "running"},
		{name: "work finished, a job it started runs", age: time.Minute, finished: true, job: "running"},
		{name: "closed by its parent, a job it started runs", age: time.Minute, byParent: true, job: "running"},
		{name: "a job it started ended", age: stoppedTabTTL, job: "ended", closed: true},
		{name: "its notice waits for its initiative's next conductor", age: stoppedTabTTL, owing: true},
		{name: "work finished, its notice waits for the next conductor", age: time.Minute, finished: true, owing: true},
		{name: "taken over by a new conductor a minute ago", age: 2 * stoppedTabTTL, adopted: time.Minute},
		{name: "taken over by a new conductor an hour ago", age: 2 * stoppedTabTTL, adopted: stoppedTabTTL, closed: true},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := fakeLife(t)
			prevFinished := WorkFinished
			WorkFinished = func(context.Context, *waveobj.Tab) bool { return tc.finished }
			prevOwes := InitiativeOwes
			InitiativeOwes = func(context.Context, *waveobj.Tab) bool { return tc.owing }
			t.Cleanup(func() { WorkFinished, InitiativeOwes = prevFinished, prevOwes })
			ctx := context.Background()
			parentTab, _ := f.agent(t, "", false)
			tabMeta := waveobj.MetaMapType{metaTabHarness: "claude", MetaParentTab: parentTab}
			for k, v := range tc.tabMeta {
				tabMeta[k] = v
			}
			tabId, blockId := seedWorker(t, tabMeta, tc.blockMeta)
			transcript := workerTranscript(t, blockId)
			if err := os.WriteFile(transcript, nil, 0o644); err != nil {
				t.Fatal(err)
			}
			written := f.now.Add(-tc.age)
			if err := os.Chtimes(transcript, written, written); err != nil {
				t.Fatal(err)
			}
			switch tc.job {
			case "running":
				runningJob(t, tabId)
			case "ended":
				endedJob(t, tabId, parentTab)
			}
			if tc.adopted != 0 {
				oref := waveobj.MakeORef(waveobj.OType_Tab, tabId)
				orphan := waveobj.MetaMapType{MetaParentTab: uuid.NewString(), MetaWorkerInitiative: "effort:eff-1"}
				if _, err := wstore.UpdateObjectMeta(ctx, oref, orphan, false); err != nil {
					t.Fatal(err)
				}
				f.now = f.now.Add(-tc.adopted)
				AdoptWorkers(ctx, func(w *waveobj.Tab) string { return map[bool]string{true: parentTab}[w.OID == tabId] })
				f.now = f.now.Add(tc.adopted)
			}
			tabIds := []string{parentTab, tabId}
			if tc.child {
				childTab, _ := seedWorker(t, waveobj.MetaMapType{metaTabHarness: "claude", MetaParentTab: tabId}, nil)
				tabIds = append(tabIds, childTab)
			}
			// the cockpit never moves the workspace's active tab, so it says nothing about what the user views
			ws := &waveobj.Workspace{OID: uuid.NewString(), TabIds: tabIds, ActiveTabId: tabId}
			SetViewedTab(parentTab)
			if tc.viewed {
				SetViewedTab(tabId)
			}
			t.Cleanup(func() { SetViewedTab("") })
			if err := wstore.DBInsert(ctx, ws); err != nil {
				t.Fatal(err)
			}

			if tc.byParent {
				if err := CloseWorker(ctx, tabId); (err == nil) != tc.closed {
					t.Errorf("CloseWorker err = %v, want closed %v", err, tc.closed)
				}
			} else {
				sweepStopped(ctx)
			}

			if got := !tabExists(t, tabId); got != tc.closed {
				t.Errorf("closed = %v, want %v", got, tc.closed)
			}
			if !tabExists(t, parentTab) {
				t.Error("the sweep closed a tab that is not a worker")
			}
		})
	}
}

func TestWorkerExitingOnItsOwnEndsDisarmed(t *testing.T) {
	f := fakeLife(t)
	parentTab, _ := f.agent(t, "", false)
	workerTab, workerBlock := f.agent(t, parentTab, false)
	plainTab, plainBlock := f.agent(t, "", false)
	conductorTab, conductorBlock := seedWorker(t,
		waveobj.MetaMapType{metaTabHarness: "claude", waveobj.MetaKey_SessionConductor: "effort:e-1"},
		waveobj.MetaMapType{waveobj.MetaKey_Controller: blockcontroller.BlockController_Cmd})

	jarvis.AgentExitHook(context.Background(), workerTab, workerBlock)
	jarvis.AgentExitHook(context.Background(), plainTab, plainBlock)
	jarvis.AgentExitHook(context.Background(), conductorTab, conductorBlock)

	if armed(t, workerBlock) {
		t.Error("a worker whose process exited is still armed, so a remount would replay its first prompt")
	}
	if armed(t, conductorBlock) {
		t.Error("a conductor whose process exited is still armed, so a remount would replay its last prompt")
	}
	if !armed(t, plainBlock) {
		t.Error("an agent tab that is not a worker was disarmed")
	}
}

// a worker whose process exits on its own with its notice owed (a failed launch, a crash) tells its parent it exited
func TestWorkerExitingWithItsNoticeOwedEndsExited(t *testing.T) {
	const running, noProcess, gone, owed = "running", "with no process", "gone", "gone, its initiative live"
	cases := []struct{ name, parent, outcome string }{
		{"its parent running", running, jarvis.WorkerEnd_Exited},
		{"its parent with no process", noProcess, jarvis.WorkerEnd_Exited},
		{"its parent gone", gone, jarvis.WorkerEnd_Orphaned},
		{"its parent gone, its notice owed to the initiative", owed, jarvis.WorkerEnd_Exited},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := fakeLife(t)
			var heard []string
			prev := WorkerEnded
			WorkerEnded = func(_ context.Context, _ *waveobj.Tab, outcome, _ string) { heard = append(heard, outcome) }
			t.Cleanup(func() { WorkerEnded = prev })
			in := fakeInitiative(t, c.parent == owed)
			parentTab, parentBlock := uuid.NewString(), ""
			if c.parent != gone && c.parent != owed {
				parentTab, parentBlock = f.agent(t, "", false)
				f.running[parentBlock] = c.parent == running
			}
			workerTab, workerBlock := f.agent(t, parentTab, true)
			if _, err := wstore.UpdateObjectMeta(context.Background(), waveobj.MakeORef(waveobj.OType_Tab, workerTab), waveobj.MetaMapType{MetaWorkerInitiative: "effort:eff-1"}, false); err != nil {
				t.Fatal(err)
			}
			f.report(t, workerBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)

			f.running[workerBlock] = false
			jarvis.AgentExitHook(context.Background(), workerTab, workerBlock)

			if armed(t, workerBlock) || blockMeta(t, workerBlock).GetBool(MetaNoticeOwed, false) {
				t.Error("the exited worker is still armed or still owes its notice")
			}
			if !slices.Equal(heard, []string{c.outcome}) {
				t.Errorf("heard %q, want %q", heard, c.outcome)
			}
			exitNotice := agentmsg.WorkerExitNotice("", workerTab, nil)
			switch c.parent {
			case running:
				if got := f.deliveredTo(parentBlock); !slices.Equal(got, []string{exitNotice}) {
					t.Errorf("delivered %q, want the exit notice once", got)
				}
			case noProcess:
				if len(f.delivered) != 0 {
					t.Fatalf("delivered %+v to a parent with no process", f.delivered)
				}
				f.running[parentBlock] = true
				f.report(t, parentBlock, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
				if got := f.deliveredTo(parentBlock); !slices.Equal(got, []string{exitNotice}) {
					t.Errorf("delivered %q once the parent ran, want the held exit notice", got)
				}
			case gone:
				if _, _, marked := orphanMark(t, workerTab); !marked {
					t.Error("the exited worker of a gone parent is not raised as an orphan")
				}
			case owed:
				if _, _, marked := orphanMark(t, workerTab); marked || !slices.Equal(in.owed, []string{exitNotice}) {
					t.Errorf("marked orphaned %v, the initiative owed %q; want the exit notice alone", marked, in.owed)
				}
			}
		})
	}
}

// a parent whose turn is still open when its last worker stops keeps running: its notice waits for that turn's end
func TestChildsStopLeavesAParentMidTurnRunning(t *testing.T) {
	type status struct{ state, hook string }
	cases := []struct {
		name     string
		statuses []status
	}{
		{"a mid-turn compaction's session start", []status{{baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit}, {baseds.AgentState_Idle, baseds.AgentHook_SessionStart}}},
		{"a resume's session start before its turn", []status{{baseds.AgentState_Idle, baseds.AgentHook_SessionStart}}},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			f := fakeLife(t)
			parentTab, parentBlock := f.agent(t, "", false)
			midTab, midBlock := f.agent(t, parentTab, true)
			childTab, _ := f.agent(t, midTab, false)
			for _, s := range c.statuses {
				f.report(t, midBlock, s.state, s.hook)
			}

			if err := StopWorker(context.Background(), childTab); err != nil {
				t.Fatal(err)
			}

			if got := f.deliveredTo(parentBlock); len(got) != 0 {
				t.Errorf("delivered %q for a worker mid-turn", got)
			}
			if !armed(t, midBlock) {
				t.Error("the worker was stopped mid-turn")
			}
		})
	}
}

// ownedJob starts a real owned job in tabId that runs until its release. At cleanup, which runs before the fakes the
// test set up earlier are restored, it is released and its line left settled.
func ownedJob(t *testing.T, tabId string, attached bool) (oid string, release func()) {
	t.Helper()
	gate := filepath.Join(t.TempDir(), "release")
	command := `while [ ! -e '` + filepath.ToSlash(gate) + `' ]; do sleep 0.1; done`
	job := &waveobj.Job{Command: command, Cwd: t.TempDir(), TabId: tabId, Owned: true, Attached: attached}
	if err := jobs.Start(context.Background(), job, nil, nil); err != nil {
		t.Fatal(err)
	}
	release = func() { os.WriteFile(gate, nil, 0o644) }
	t.Cleanup(func() {
		release()
		settledJob(t, job.OID)
	})
	return job.OID, release
}

// settledJob waits until the job has ended and its line left owed, and returns it.
func settledJob(t *testing.T, oid string) *waveobj.Job {
	t.Helper()
	for deadline := time.Now().Add(20 * time.Second); time.Now().Before(deadline); time.Sleep(50 * time.Millisecond) {
		job, err := jobs.Get(context.Background(), oid)
		if err != nil {
			t.Fatal(err)
		}
		if job.LineState != "" && job.LineState != jobs.LineOwed {
			return job
		}
	}
	t.Fatalf("job %s did not end and settle its line", oid)
	return nil
}

// attachedJob stores an attached owned job of tabId: still running, or ended with its end awaited.
func attachedJob(t *testing.T, tabId string, awaited bool) *waveobj.Job {
	t.Helper()
	job := &waveobj.Job{Command: "go test ./...", TabId: tabId, Owned: true, Attached: true, StartedTs: time.Now().UnixMilli()}
	if awaited {
		job.End, job.EndedTs, job.LineState = jobs.EndExited, time.Now().UnixMilli(), jobs.LineAwaited
		job.Line = "job " + uuid.NewString()[:8] + " exited 0 after 2m: go test ./...\nok"
	}
	if err := jobs.Insert(context.Background(), job); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { jobs.Delete(context.Background(), job.OID) })
	return job
}

// a turn's end is the one moment the worker stops waiting on its attached jobs: each goes background, and one that
// already ended routes its line, which takes lifeMu, so the detach runs outside it
func TestTurnEndDetachesTheTabsAttachedJobs(t *testing.T) {
	for _, tc := range []struct {
		name       string
		parented   bool
		state      string
		hook       string
		ended      bool
		wantDetach bool
	}{
		{"a worker's idle", true, baseds.AgentState_Idle, baseds.AgentHook_Stop, false, true},
		{"a top-level agent's idle", false, baseds.AgentState_Idle, baseds.AgentHook_Stop, false, true},
		{"an ended agent", true, baseds.AgentState_Idle, "SessionEnd", true, true},
		{"a working report", true, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit, false, false},
		{"a session start's idle", true, baseds.AgentState_Idle, baseds.AgentHook_SessionStart, false, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := fakeLife(t)
			parentTab := ""
			if tc.parented {
				parentTab, _ = f.agent(t, "", false)
			}
			tabId, blockId := f.agent(t, parentTab, false)
			running, awaited := attachedJob(t, tabId, false), attachedJob(t, tabId, true)

			ev := blockcontroller.AgentStatusEvent(blockId, tc.state, "claude", f.now.UnixMilli())
			data := ev.Data.(baseds.AgentStatusData)
			data.Hook, data.Ended = tc.hook, tc.ended
			ev.Data = data
			wps.Broker.Publish(ev)
			NoteStatus(context.Background(), &data)

			gotRunning, err := jobs.Get(context.Background(), running.OID)
			if err != nil {
				t.Fatal(err)
			}
			if gotRunning.Attached == tc.wantDetach {
				t.Errorf("running job attached %v, want detached %v", gotRunning.Attached, tc.wantDetach)
			}
			if got := lineState(t, awaited.OID); (got != jobs.LineAwaited) != tc.wantDetach {
				t.Errorf("ended job's line %q, want it routed %v", got, tc.wantDetach)
			}
		})
	}
}

// an exit with no turn-end report still ends the wait: a crash, or a stop whose exit is absorbed
func TestAgentExitDetachesItsAttachedJobs(t *testing.T) {
	for _, tc := range []struct {
		name    string
		stopped bool
	}{
		{"a crash", false},
		{"a stop's absorbed exit", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			f := fakeLife(t)
			parentTab, _ := f.agent(t, "", false)
			tabId, blockId := f.agent(t, parentTab, false)
			oid, _ := ownedJob(t, tabId, true)
			if tc.stopped {
				if err := StopWorker(context.Background(), tabId); err != nil {
					t.Fatal(err)
				}
			}
			f.running[blockId] = false
			onAgentExit(context.Background(), tabId, blockId)

			if err := jobs.Kill(context.Background(), oid); err != nil {
				t.Fatal(err)
			}
			got := settledJob(t, oid)
			if got.End != jobs.EndKilled || got.LineState == jobs.LineAwaited {
				t.Errorf("End %q line %q, want killed with its line routed", got.End, got.LineState)
			}
		})
	}
}

// the idle sweep keeps a worker while a progress line is still due to it, then parks it as it does for a plain job:
// its owned job keeps running, and its end resumes it
func TestIdleSweepParksAWorkerWithItsOwnedJobRunningOnceItsLinesEnd(t *testing.T) {
	f := fakeLife(t)
	isolateGate(t)
	started := make(chan string, 1)
	t.Cleanup(SetStartForTest(func(_ context.Context, tabId, _ string) error {
		started <- tabId
		return nil
	}))
	parentTab, _ := f.agent(t, "", false)
	tabId, blockId := seedWorker(t,
		waveobj.MetaMapType{MetaParentTab: parentTab, metaTabHarness: "claude"},
		waveobj.MetaMapType{
			waveobj.MetaKey_Controller: blockcontroller.BlockController_Cmd,
			waveobj.MetaKey_CmdCwd:     t.TempDir(),
			waveobj.MetaKey_CmdArgs:    []string{"--session-id", "sess-1", "the task"},
			MetaSessionId:              "sess-1",
			"agent:baseargs":           []string{},
			MetaNoticeOwed:             true,
		})
	f.running[blockId] = true
	t.Cleanup(func() { memgate.ReleaseOwner(jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: blockId}) })
	oid, release := ownedJob(t, tabId, true)
	f.report(t, blockId, baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit)
	f.report(t, blockId, baseds.AgentState_Idle, baseds.AgentHook_Stop)

	f.now = f.now.Add(orchestrate.WorkerCacheTTL - time.Minute)
	sweepProgress(context.Background())
	if len(f.deliveredTo(blockId)) != 1 {
		t.Fatalf("lines %q, want the job's first progress line", f.deliveredTo(blockId))
	}
	// the worker never takes a turn on the line, so it idles past its cache with lines still due
	f.now = f.now.Add(10 * time.Minute)
	sweepIdle(context.Background())
	if !armed(t, blockId) {
		t.Fatal("the worker was parked while a progress line is still due to it")
	}

	f.now = f.now.Add(45 * time.Minute)
	sweepIdle(context.Background())
	if armed(t, blockId) {
		t.Fatal("the parked worker still runs past its lines' span")
	}
	if !blockMeta(t, blockId).GetBool(MetaNoticeOwed, false) {
		t.Error("the parked worker's notice is no longer owed")
	}
	if job, err := jobs.Get(context.Background(), oid); err != nil || job.End != "" {
		t.Fatalf("owned job %+v (%v), want it still running past the park", job, err)
	}
	release()

	select {
	case got := <-started:
		if got != tabId {
			t.Errorf("resumed tab %s, want the worker's %s", got, tabId)
		}
	case <-time.After(20 * time.Second):
		t.Fatal("the owned job's end did not resume its parked worker")
	}
	if got := settledJob(t, oid); got.End != jobs.EndExited {
		t.Errorf("owned job ended %q, want it left to exit", got.End)
	}
}
