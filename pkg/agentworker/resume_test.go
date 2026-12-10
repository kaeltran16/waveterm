// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentworker

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/consult"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
)

type startCall struct{ tabId, blockId string }

// stubStart records each process start in place of a pty, failing with err when it is set.
func stubStart(t *testing.T, err error) *[]startCall {
	t.Helper()
	calls := &[]startCall{}
	old := startAgentTab
	startAgentTab = func(_ context.Context, tabId, blockId string) error {
		*calls = append(*calls, startCall{tabId, blockId})
		return err
	}
	t.Cleanup(func() { startAgentTab = old })
	return calls
}

// seedStoppedWorker stores a claude worker as its stop leaves it: disarmed, with its session and launch flags.
func seedStoppedWorker(t *testing.T, cwd string) (tabId, blockId string) {
	t.Helper()
	return seedWorker(t,
		waveobj.MetaMapType{MetaParentTab: "parent-tab", "session:agent": "claude"},
		waveobj.MetaMapType{
			waveobj.MetaKey_Controller: "",
			waveobj.MetaKey_CmdCwd:     cwd,
			waveobj.MetaKey_CmdArgs:    []string{"--session-id", "sess-1", "--model", "opus", "the task"},
			waveobj.MetaKey_CmdEnv:     map[string]any{consult.PromptCacheTTLEnv: consult.ShortSessionCacheTTL},
			MetaSessionId:              "sess-1",
			"agent:baseargs":           []string{"--model", "opus"},
		})
}

func TestResumeWorkerStartsItsSessionWithTheMessage(t *testing.T) {
	isolateGate(t)
	starts := stubStart(t, nil)
	updates := recordBlockUpdates(t)
	tabId, blockId := seedStoppedWorker(t, t.TempDir())

	if err := ResumeWorker(context.Background(), tabId, "and the docs"); err != nil {
		t.Fatalf("ResumeWorker: %v", err)
	}
	if c, heard := updates.controller(blockId); !heard || c != "cmd" {
		t.Errorf("the frontend last heard controller %q (heard %v), want the arm broadcast", c, heard)
	}
	t.Cleanup(func() { memgate.ReleaseOwner(jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: blockId}) })
	if want := (startCall{tabId, blockId}); len(*starts) != 1 || (*starts)[0] != want {
		t.Fatalf("starts = %+v, want one of %+v", *starts, want)
	}
	meta := blockMeta(t, blockId)
	if got := meta.GetString(waveobj.MetaKey_Controller, ""); got != "cmd" {
		t.Errorf("controller = %q, want the block armed as cmd", got)
	}
	wantArgs := []string{"--resume", "sess-1", "--model", "opus", "and the docs"}
	if got := meta.GetStringList(waveobj.MetaKey_CmdArgs); !slices.Equal(got, wantArgs) {
		t.Errorf("args = %q, want %q", got, wantArgs)
	}
	if env := meta.GetMap(waveobj.MetaKey_CmdEnv); env.GetString(consult.PromptCacheTTLEnv, "") != consult.ShortSessionCacheTTL {
		t.Errorf("cmd:env %v, want a worker kept on the short cache TTL", env)
	}
	if n := memgate.LiveClaimsForTest(); n != 1 {
		t.Errorf("the gate holds %d claims, want the resumed worker's one", n)
	}
	oref := waveobj.MakeORef(waveobj.OType_Block, blockId).String()
	events := wps.Broker.ReadEventHistory(wps.Event_AgentStatus, oref, 1)
	if len(events) != 1 || events[0].Data.(baseds.AgentStatusData).State != baseds.AgentState_Working {
		t.Errorf("retained status = %+v, want working", events)
	}
}

// a session no agent started resumes in its own session as a worker does; ResumeWorker still refuses it
func TestResumeSessionResumesAnUnparentedSession(t *testing.T) {
	isolateGate(t)
	starts := stubStart(t, nil)
	tabId, blockId := seedWorker(t,
		waveobj.MetaMapType{"session:agent": "claude"},
		waveobj.MetaMapType{
			waveobj.MetaKey_Controller: "",
			waveobj.MetaKey_CmdCwd:     t.TempDir(),
			MetaSessionId:              "sess-2",
			"agent:baseargs":           []string{"--permission-mode", "bypassPermissions"},
		})

	if err := ResumeWorker(context.Background(), tabId, "x"); err == nil || !strings.Contains(err.Error(), "not a worker") {
		t.Fatalf("ResumeWorker err = %v, want it to refuse a tab that is not a worker", err)
	}
	if err := ResumeSession(context.Background(), tabId, "initiative: resumed"); err != nil {
		t.Fatalf("ResumeSession: %v", err)
	}
	t.Cleanup(func() { memgate.ReleaseOwner(jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: blockId}) })
	wantArgs := []string{"--resume", "sess-2", "--permission-mode", "bypassPermissions", "initiative: resumed"}
	if got := blockMeta(t, blockId).GetStringList(waveobj.MetaKey_CmdArgs); !slices.Equal(got, wantArgs) || len(*starts) != 1 {
		t.Errorf("args %q after %d starts, want %q once", got, len(*starts), wantArgs)
	}
	// one started before sessions got the long cache gets it on its next resume
	if env := blockMeta(t, blockId).GetMap(waveobj.MetaKey_CmdEnv); env.GetString(consult.PromptCacheTTLEnv, "") != consult.LongSessionCacheTTL {
		t.Errorf("cmd:env %v, want the long cache TTL", env)
	}
}

// seedSession stores a claude session StartSession opened, on the workers' short cache, running when running is set
func seedSession(t *testing.T, f *lifeFakes, running bool) (tabId, blockId string) {
	t.Helper()
	controller := ""
	if running {
		controller = blockcontroller.BlockController_Cmd
	}
	tabId, blockId = seedWorker(t,
		waveobj.MetaMapType{metaTabHarness: "claude", waveobj.MetaKey_SessionConductor: "effort:e-1"},
		waveobj.MetaMapType{
			waveobj.MetaKey_Controller:          controller,
			waveobj.MetaKey_CmdCwd:              t.TempDir(),
			waveobj.MetaKey_CmdArgs:             []string{"--resume", "sess-old", "--permission-mode", "bypassPermissions", "go on"},
			waveobj.MetaKey_CmdEnv:              map[string]any{consult.PromptCacheTTLEnv: consult.ShortSessionCacheTTL},
			MetaSessionId:                       "sess-old",
			waveobj.MetaKey_AgentTranscriptPath: "/t/sess-old.jsonl",
			"agent:baseargs":                    []string{"--permission-mode", "bypassPermissions"},
		})
	f.running[blockId] = running
	return tabId, blockId
}

func TestRestartSessionStartsANewSessionInTheSameTab(t *testing.T) {
	for _, running := range []bool{false, true} {
		t.Run(fmt.Sprintf("running=%v", running), func(t *testing.T) {
			isolateGate(t)
			f := fakeLife(t)
			starts := stubStart(t, nil)
			tabId, blockId := seedSession(t, f, running)
			t.Cleanup(func() { memgate.ReleaseOwner(jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: blockId}) })

			if err := RestartSession(context.Background(), tabId, "initiative: run aaaa1111 landed"); err != nil {
				t.Fatalf("RestartSession: %v", err)
			}
			if want := (startCall{tabId, blockId}); len(*starts) != 1 || (*starts)[0] != want {
				t.Fatalf("starts = %+v, want one of %+v", *starts, want)
			}
			meta := blockMeta(t, blockId)
			sessionId := meta.GetString(MetaSessionId, "")
			if sessionId == "" || sessionId == "sess-old" {
				t.Fatalf("session id %q, want a new one", sessionId)
			}
			wantArgs := []string{"--permission-mode", "bypassPermissions", "--session-id", sessionId, "initiative: run aaaa1111 landed"}
			if got := meta.GetStringList(waveobj.MetaKey_CmdArgs); !slices.Equal(got, wantArgs) {
				t.Errorf("args %q, want %q", got, wantArgs)
			}
			if env := meta.GetMap(waveobj.MetaKey_CmdEnv); env.GetString(consult.PromptCacheTTLEnv, "") != consult.LongSessionCacheTTL {
				t.Errorf("cmd:env %v, want the long cache TTL", env)
			}
			if n := memgate.LiveClaimsForTest(); n != 1 {
				t.Errorf("the gate holds %d claims, want the new session's one", n)
			}
			f.running[blockId] = true
			if running {
				// the replaced session's SessionEnd, heard after the new session started
				oref := waveobj.MakeORef(waveobj.OType_Block, blockId).String()
				if !ReplacedSessionEnd(&baseds.AgentStatusData{ORef: oref, Ended: true, TranscriptPath: "/t/sess-old.jsonl"}) {
					t.Error("the replaced session's late end was taken as the block's")
				}
				if ReplacedSessionEnd(&baseds.AgentStatusData{ORef: oref, Ended: true, TranscriptPath: "/t/sess-new.jsonl"}) {
					t.Error("the new session's own end was taken as the replaced one's")
				}
				// the replaced process's exit, heard after the re-arm
				jarvis.AgentExitHook(context.Background(), tabId, blockId)
				if !armed(t, blockId) {
					t.Fatal("the replaced process's late exit disarmed the new session")
				}
			}
			jarvis.AgentExitHook(context.Background(), tabId, blockId)
			if armed(t, blockId) {
				t.Error("the new session's own exit left its block armed")
			}
		})
	}
}

// a resume can re-arm a block before the exit of the process that ended it is heard; that late exit is not the resumed
// session's, and its own exit after it still disarms the block
func TestResumedSessionOutlivesItsOldProcesssLateExit(t *testing.T) {
	cases := []struct {
		name      string
		conductor bool
		stopped   bool // stopped by Arc, else its process exited on its own
	}{
		{"worker stopped by Arc", false, true},
		{"conductor stopped by Arc", true, true},
		{"worker that exited on its own", false, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			isolateGate(t)
			f := fakeLife(t)
			stubStart(t, nil)
			resumeFn := ResumeWorker
			var tabId, blockId string
			if c.conductor {
				resumeFn = ResumeSession
				tabId, blockId = seedSession(t, f, true)
			} else {
				tabId, blockId = seedWorker(t,
					waveobj.MetaMapType{metaTabHarness: "claude", MetaParentTab: "parent-tab"},
					waveobj.MetaMapType{
						waveobj.MetaKey_Controller: blockcontroller.BlockController_Cmd,
						waveobj.MetaKey_CmdCwd:     t.TempDir(),
						MetaSessionId:              "sess-1",
						"agent:baseargs":           []string{"--model", "opus"},
					})
				f.running[blockId] = true
			}
			t.Cleanup(func() { memgate.ReleaseOwner(jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: blockId}) })

			if c.stopped {
				if err := StopWorker(context.Background(), tabId); err != nil {
					t.Fatalf("StopWorker: %v", err)
				}
			} else {
				jarvis.AgentExitHook(context.Background(), tabId, blockId)
			}
			if armed(t, blockId) {
				t.Fatal("the ended session is still armed")
			}
			if err := resumeFn(context.Background(), tabId, "a line"); err != nil {
				t.Fatalf("resume: %v", err)
			}
			if c.stopped {
				// the stopped process's exit, heard after the re-arm
				jarvis.AgentExitHook(context.Background(), tabId, blockId)
				if !armed(t, blockId) {
					t.Fatal("the stopped process's late exit disarmed the resumed session")
				}
			}
			jarvis.AgentExitHook(context.Background(), tabId, blockId)
			if armed(t, blockId) {
				t.Error("the resumed session's own exit left its block armed")
			}
		})
	}
}

// each refusal leaves the worker as it was: disarmed, with no process started and no claim held
func TestResumeWorkerRefusalsLeaveItStopped(t *testing.T) {
	cases := []struct {
		name     string
		arrange  func(t *testing.T, setFree func(uint64))
		startErr error
		want     string
	}{
		{name: "gate refuses", arrange: func(t *testing.T, setFree func(uint64)) {
			// an empty book always admits, so another claim holds the memory
			held, ok := memgate.TryAdmit(memgate.Request{Tag: memgate.Tag{RunId: "run-1", TaskId: "t-2", Role: memgate.RoleWorker}})
			if !ok {
				t.Fatal("an empty book must admit")
			}
			t.Cleanup(held.Release)
			setFree(1 << 30)
		}, want: "memory is short"},
		{name: "snapshot app outside its scratch dir", arrange: func(t *testing.T, _ func(uint64)) {
			t.Setenv(wavebase.ArcSnapshotVarName, "1")
		}, want: "snapshot store"},
		{name: "process fails to start", startErr: errors.New("pty refused"), want: "pty refused"},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			setFree := isolateGate(t)
			if c.arrange != nil {
				c.arrange(t, setFree)
			}
			before := memgate.LiveClaimsForTest()
			starts := stubStart(t, c.startErr)
			tabId, blockId := seedStoppedWorker(t, t.TempDir())

			err := ResumeWorker(context.Background(), tabId, "go on")
			if err == nil || !strings.Contains(err.Error(), c.want) {
				t.Fatalf("err = %v, want one containing %q", err, c.want)
			}
			if c.startErr == nil && len(*starts) != 0 {
				t.Errorf("a refused resume started the process: %+v", *starts)
			}
			if got := blockMeta(t, blockId).GetString(waveobj.MetaKey_Controller, ""); got != "" {
				t.Errorf("controller = %q, want the worker still disarmed", got)
			}
			if after := memgate.LiveClaimsForTest(); after != before {
				t.Errorf("the gate's book went from %d to %d claims", before, after)
			}
		})
	}
}
