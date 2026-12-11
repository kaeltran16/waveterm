// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package blockcontroller

import (
	"context"
	"encoding/base64"
	"errors"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/filestore"
	"github.com/wavetermdev/waveterm/pkg/shellexec"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// TestMain gives the tests a real wstore in a throwaway data dir.
func TestMain(m *testing.M) {
	dir, err := os.MkdirTemp("", "blockcontroller-test-*")
	if err != nil {
		panic(err)
	}
	wavebase.DataHome_VarCache = dir
	if err := wavebase.EnsureWaveDBDir(); err != nil {
		panic(err)
	}
	if err := wstore.InitWStore(); err != nil {
		panic(err)
	}
	if err := filestore.InitFilestore(); err != nil {
		panic(err)
	}
	code := m.Run()
	os.RemoveAll(dir)
	os.Exit(code)
}

func TestAgentStatusEvent(t *testing.T) {
	ev := AgentStatusEvent("abc", baseds.AgentState_Idle, "codex", 1717000000000)
	if ev.Event != wps.Event_AgentStatus {
		t.Fatalf("event = %q, want %q", ev.Event, wps.Event_AgentStatus)
	}
	if ev.Persist != 1 {
		t.Errorf("persist = %d, want 1", ev.Persist)
	}
	if len(ev.Scopes) != 1 || ev.Scopes[0] != "block:abc" {
		t.Errorf("scopes = %v, want [block:abc]", ev.Scopes)
	}
	data, ok := ev.Data.(baseds.AgentStatusData)
	if !ok {
		t.Fatalf("data type = %T, want baseds.AgentStatusData", ev.Data)
	}
	if data.State != baseds.AgentState_Idle || data.ORef != "block:abc" || data.Agent != "codex" || data.Ts != 1717000000000 {
		t.Errorf("data = %#v, want idle/block:abc/codex/ts", data)
	}
}

func TestIdleOnExitEvent(t *testing.T) {
	// agent session -> idle event carrying the runtime as agent
	meta := waveobj.MetaMapType{"session:agent": "claude"}
	// the retained event is what a reloaded roster seeds from, so it keeps the transcript the agent reported
	blockMeta := waveobj.MetaMapType{waveobj.MetaKey_AgentTranscriptPath: "/t/s.jsonl"}
	ev := idleOnExitEvent("blk1", meta, blockMeta, 42)
	if ev == nil {
		t.Fatal("agent session should produce an idle event, got nil")
	}
	data := ev.Data.(baseds.AgentStatusData)
	if data.State != baseds.AgentState_Idle || data.ORef != "block:blk1" || data.Agent != "claude" || data.TranscriptPath != "/t/s.jsonl" {
		t.Errorf("data = %#v, want idle/block:blk1/claude with its transcript", data)
	}

	// codex runtime preserved
	if ev := idleOnExitEvent("blk1", waveobj.MetaMapType{"session:agent": "codex"}, nil, 42); ev == nil || ev.Data.(baseds.AgentStatusData).Agent != "codex" {
		t.Errorf("codex runtime not preserved: %#v", ev)
	}

	// plain terminal (no session:agent) -> no emit
	if ev := idleOnExitEvent("blk1", waveobj.MetaMapType{}, blockMeta, 42); ev != nil {
		t.Errorf("non-agent block should emit nothing, got %#v", ev)
	}
}

func TestExitHookIsSilentDuringShutdown(t *testing.T) {
	oldHook := AgentOutcomeHook
	AgentOutcomeHook = func(string, int) {}
	t.Cleanup(func() { AgentOutcomeHook = oldHook; shuttingDown.Store(false) })

	if exitHook() == nil {
		t.Fatal("a normal exit must reach the outcome hook")
	}
	shuttingDown.Store(true)
	if exitHook() != nil {
		t.Fatal("an exit caused by server shutdown is not a worker failure")
	}
}

func TestOutputPublishDue(t *testing.T) {
	interval := outputPublishInterval.Milliseconds()
	if !outputPublishDue(0, 5_000) {
		t.Fatal("a block's first output is published")
	}
	if outputPublishDue(5_000, 5_000+interval-1) {
		t.Fatal("output inside the interval is not republished")
	}
	if !outputPublishDue(5_000, 5_000+interval) {
		t.Fatal("output after the interval is republished")
	}
}

func TestAgentShouldCloseOnExit(t *testing.T) {
	agentTab := waveobj.MetaMapType{"session:agent": "claude"}
	plainTab := waveobj.MetaMapType{}
	// a session that started records its transcript; meta read back from the store holds lists as []any
	session := func(extra waveobj.MetaMapType) waveobj.MetaMapType {
		m := waveobj.MetaMapType{waveobj.MetaKey_AgentTranscripts: []any{"/t/s.jsonl"}}
		for k, v := range extra {
			m[k] = v
		}
		return m
	}
	tests := []struct {
		name     string
		block    waveobj.MetaMapType
		tab      waveobj.MetaMapType
		exitCode int
		want     bool
	}{
		{"agent clean exit closes", session(nil), agentTab, 0, true},
		{"agent nonzero exit closes", session(nil), agentTab, 1, true},
		{"agent keeponexit keeps", session(waveobj.MetaMapType{"cmd:keeponexit": true}), agentTab, 0, false},
		{"agent keeponexit keeps on nonzero too", session(waveobj.MetaMapType{"cmd:keeponexit": true}), agentTab, 1, false},
		{"agent force closes over keeponexit", session(waveobj.MetaMapType{"cmd:keeponexit": true, "cmd:closeonexitforce": true}), agentTab, 1, true},
		{"agent exit before a session keeps", waveobj.MetaMapType{}, agentTab, 0, false},
		{"agent nonzero exit before a session keeps", waveobj.MetaMapType{}, agentTab, 1, false},
		{"agent failed start keeps", waveobj.MetaMapType{}, agentTab, startFailedExitCode, false},
		{"agent empty transcript list keeps", waveobj.MetaMapType{waveobj.MetaKey_AgentTranscripts: []any{}}, agentTab, 1, false},
		{"agent force closes before a session", waveobj.MetaMapType{"cmd:closeonexitforce": true}, agentTab, 1, true},
		{"plain terminal no flags keeps", waveobj.MetaMapType{}, plainTab, 0, false},
		{"plain closeonexit clean exit closes", waveobj.MetaMapType{"cmd:closeonexit": true}, plainTab, 0, true},
		{"plain closeonexit nonzero keeps", waveobj.MetaMapType{"cmd:closeonexit": true}, plainTab, 1, false},
		{"plain force closes", waveobj.MetaMapType{"cmd:closeonexitforce": true}, plainTab, 1, true},
	}
	for _, tc := range tests {
		got := agentShouldCloseOnExit(tc.block, tc.tab, tc.exitCode)
		if got != tc.want {
			t.Errorf("%s: agentShouldCloseOnExit(%v, %v, %d) = %v, want %v", tc.name, tc.block, tc.tab, tc.exitCode, got, tc.want)
		}
	}
}

// an agent tab that exited before it reported a session stays exited when its terminal mounts again (a terminal's
// first layout resyncs without force), also after a wavesrv restart left no controller in memory: only Restart, a
// forced resync, runs it again
func TestResyncOfADoneController(t *testing.T) {
	agentTab := waveobj.MetaMapType{"session:agent": "claude"}
	afterSession := waveobj.MetaMapType{waveobj.MetaKey_AgentTranscripts: []any{"/t/s.jsonl"}}
	// a remote connection refuses the replacement's start, so a restart swaps the controller without running a process
	const conn = "remote-host"
	tests := []struct {
		name          string
		blockMeta     waveobj.MetaMapType
		tabMeta       waveobj.MetaMapType
		quit          bool // the exit is a quit's kill
		serverRestart bool
		force         bool
		wantExited    bool
	}{
		{"agent tab exited before a session stays exited", nil, agentTab, false, false, false, true},
		{"restart runs a pre-session exit again", nil, agentTab, false, false, true, false},
		{"agent tab exited after a session restarts", afterSession, agentTab, false, false, false, false},
		{"plain terminal restarts", nil, waveobj.MetaMapType{}, false, false, false, false},
		{"a pre-session exit stays exited after a wavesrv restart", nil, agentTab, false, true, false, true},
		{"restart runs a pre-session exit again after a wavesrv restart", nil, agentTab, false, true, true, false},
		{"agent tab exited after a session starts after a wavesrv restart", afterSession, agentTab, false, true, false, false},
		{"an agent a quit killed before its session starts after a wavesrv restart", nil, agentTab, true, true, false, false},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			tab := &waveobj.Tab{OID: uuid.NewString(), Meta: tc.tabMeta}
			blockMeta := waveobj.MetaMapType{waveobj.MetaKey_Controller: BlockController_Cmd, waveobj.MetaKey_Connection: conn}
			for k, v := range tc.blockMeta {
				blockMeta[k] = v
			}
			block := &waveobj.Block{OID: uuid.NewString(), ParentORef: waveobj.MakeORef(waveobj.OType_Tab, tab.OID).String(), Meta: blockMeta}
			tab.BlockIds = []string{block.OID}
			if err := wstore.DBInsert(ctx, tab); err != nil {
				t.Fatal(err)
			}
			if err := wstore.DBInsert(ctx, block); err != nil {
				t.Fatal(err)
			}
			sc := MakeShellController(tab.OID, block.OID, BlockController_Cmd, conn).(*ShellController)
			registerController(block.OID, sc)
			sc.markRunning(nil)
			shuttingDown.Store(tc.quit)
			sc.markExited(1)
			shuttingDown.Store(false)
			t.Cleanup(func() { DestroyBlockController(block.OID) })
			before := *sc.GetRuntimeStatus()
			if tc.serverRestart {
				DestroyBlockController(block.OID)
			}

			// the replacement's refused start is the error a restart returns here; the controller says what happened
			_ = ResyncController(ctx, tab.OID, block.OID, nil, tc.force)

			after := *getController(block.OID).GetRuntimeStatus()
			exited := after.ShellProcStatus == Status_Done && after.ShellProcExitCode == before.ShellProcExitCode &&
				after.ShellProcStartTs == before.ShellProcStartTs && after.ShellProcExitTs == before.ShellProcExitTs
			if exited != tc.wantExited {
				t.Fatalf("status = %+v, want exited as it was (%v): %+v", after, tc.wantExited, before)
			}
			if !tc.force {
				return
			}
			stored, err := wstore.DBMustGet[*waveobj.Block](ctx, block.OID)
			if err != nil {
				t.Fatal(err)
			}
			if stored.Meta.HasKey(waveobj.MetaKey_CmdExitTs) {
				t.Fatalf("a restarted block keeps its exit record: %v", stored.Meta)
			}
		})
	}
}

// a launch that never produced a process (CreateProcess refusing an over-long command line, a bad cwd) must
// end like an exit: otherwise the controller reads "init" forever and a worker's run never learns it died
func TestFailedStartEndsLikeAnExit(t *testing.T) {
	oldHook := AgentOutcomeHook
	exited := make(chan int, 1)
	AgentOutcomeHook = func(_ string, exitCode int) { exited <- exitCode }
	t.Cleanup(func() { AgentOutcomeHook = oldHook })

	sc := MakeShellController("tab-1", "block-1", BlockController_Cmd, "").(*ShellController)
	sc.failStart(errors.New("The filename or extension is too long."))

	st := sc.GetRuntimeStatus()
	if st.ShellProcStatus != Status_Done || st.ShellProcExitCode == 0 {
		t.Fatalf("status = %q exit %d, want done with a nonzero exit", st.ShellProcStatus, st.ShellProcExitCode)
	}
	// no process ran, so there is an end but no start
	if st.ShellProcStartTs != 0 || st.ShellProcExitTs == 0 {
		t.Fatalf("stamps start %d exit %d, want an exit stamp only", st.ShellProcStartTs, st.ShellProcExitTs)
	}
	select {
	case code := <-exited:
		if code == 0 {
			t.Fatal("the outcome hook must hear a failing exit code")
		}
	case <-time.After(time.Second):
		t.Fatal("the outcome hook never heard the failed start")
	}
}

// A start returns once it settled. A caller that reads the status next (a conductor's delivery asks whether its
// session runs) read a start in flight as stopped and started the block again; initiative 6d175339 then ran two
// conductors in one tab.
func TestForcedResyncReturnsOnceTheStartSettled(t *testing.T) {
	ctx := context.Background()
	tab := &waveobj.Tab{OID: uuid.NewString()}
	// no cmd: the start fails before any process exists, the same on every machine
	block := &waveobj.Block{OID: uuid.NewString(), ParentORef: waveobj.MakeORef(waveobj.OType_Tab, tab.OID).String(),
		Meta: waveobj.MetaMapType{waveobj.MetaKey_Controller: BlockController_Cmd}}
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
	if st := getController(block.OID).GetRuntimeStatus(); st.ShellProcStatus == Status_Init {
		t.Fatalf("the resync returned with its start still in flight: %+v", st)
	}
}

// fakeCmd is a started process that records its kill.
type fakeCmd struct {
	shellexec.ConnInterface
	killed chan struct{}
}

func (c *fakeCmd) KillGraceful(time.Duration) { c.killed <- struct{}{} }
func (c *fakeCmd) Wait() error                { return nil }
func (c *fakeCmd) Close() error               { return nil }

// A destroy that lands while the process starts must end it: the controller is no longer registered, so the process
// would run on where no stop reaches it, beside the block's next one.
func TestAProcessStartedOnADestroyedControllerIsEnded(t *testing.T) {
	sc := MakeShellController("tab", "destroyed-mid-start", BlockController_Cmd, "").(*ShellController)
	sc.Stop(true, Status_Done, true)
	cmd := &fakeCmd{killed: make(chan struct{}, 1)}
	proc := &shellexec.ShellProc{Cmd: cmd, CloseOnce: &sync.Once{}, DoneCh: make(chan any)}

	if sc.adoptStarted(proc) {
		t.Fatal("a destroyed controller adopted a process")
	}
	select {
	case <-cmd.killed:
	case <-time.After(time.Second):
		t.Fatal("the process its destroyed controller started was left running")
	}
	if st := sc.GetRuntimeStatus(); st.ShellProcStatus == Status_Running {
		t.Fatalf("a destroyed controller reads running: %+v", st)
	}
}

// the cockpit shows how long a start has run and when it ended, across a reload, from these stamps
func TestProcessStampsFollowStartAndExit(t *testing.T) {
	cc := &captureClient{}
	prevClient := wps.Broker.GetClient()
	wps.Broker.SetClient(cc)
	t.Cleanup(func() { wps.Broker.SetClient(prevClient) })
	const subscriber = "process-stamps"
	wps.Broker.Subscribe(subscriber, wps.SubscriptionRequest{Event: wps.Event_ControllerStatus, AllScopes: true})
	t.Cleanup(func() { wps.Broker.Unsubscribe(subscriber, wps.Event_ControllerStatus) })
	lastEvent := func() *BlockControllerRuntimeStatus {
		cc.mu.Lock()
		defer cc.mu.Unlock()
		if len(cc.events) == 0 {
			t.Fatal("no controllerstatus event was published")
		}
		return cc.events[len(cc.events)-1].Data.(*BlockControllerRuntimeStatus)
	}

	sc := MakeShellController("tab-1", "stamps-block", BlockController_Cmd, "").(*ShellController)
	before := time.Now().UnixMilli()
	sc.markRunning(nil)
	running := sc.GetRuntimeStatus()
	if running.ShellProcStartTs < before || running.ShellProcStartTs > time.Now().UnixMilli() || running.ShellProcExitTs != 0 {
		t.Fatalf("running stamps start %d exit %d, want a start stamp from now and no exit", running.ShellProcStartTs, running.ShellProcExitTs)
	}
	if ev := lastEvent(); ev.ShellProcStartTs != running.ShellProcStartTs || ev.ShellProcExitTs != 0 {
		t.Fatalf("running event stamps %d/%d, want %d/0", ev.ShellProcStartTs, ev.ShellProcExitTs, running.ShellProcStartTs)
	}

	sc.markExited(3)
	done := sc.GetRuntimeStatus()
	if done.ShellProcStatus != Status_Done || done.ShellProcStartTs != running.ShellProcStartTs || done.ShellProcExitTs < done.ShellProcStartTs {
		t.Fatalf("done status %q stamps start %d exit %d, want done keeping the start and an exit after it", done.ShellProcStatus, done.ShellProcStartTs, done.ShellProcExitTs)
	}
	if ev := lastEvent(); ev.ShellProcStartTs != done.ShellProcStartTs || ev.ShellProcExitTs != done.ShellProcExitTs {
		t.Fatalf("done event stamps %d/%d, want %d/%d", ev.ShellProcStartTs, ev.ShellProcExitTs, done.ShellProcStartTs, done.ShellProcExitTs)
	}

	// a restart runs a new process: its own start, and no exit yet
	sc.markRunning(nil)
	if again := sc.GetRuntimeStatus(); again.ShellProcStartTs < done.ShellProcExitTs || again.ShellProcExitTs != 0 {
		t.Fatalf("restarted stamps start %d exit %d, want a fresh start and no exit", again.ShellProcStartTs, again.ShellProcExitTs)
	}
}

func TestStartTermSizeFallsBackToTheTerminalsLastSize(t *testing.T) {
	stored := waveobj.TermSize{Rows: 41, Cols: 142}
	block := &waveobj.Block{RuntimeOpts: &waveobj.RuntimeOpts{TermSize: stored}}

	// a worker start names no size (run d94aeda3's resumed lead drew for 24x80 in a 41x142 terminal)
	if got := startTermSize(&waveobj.RuntimeOpts{}, block); got != stored {
		t.Errorf("empty rtOpts: size = %+v, want the block's %+v", got, stored)
	}
	if got := startTermSize(nil, block); got != stored {
		t.Errorf("nil rtOpts: size = %+v, want the block's %+v", got, stored)
	}
	named := waveobj.TermSize{Rows: 30, Cols: 100}
	if got := startTermSize(&waveobj.RuntimeOpts{TermSize: named}, block); got != named {
		t.Errorf("named rtOpts: size = %+v, want %+v", got, named)
	}
}

func TestSendInputKeepsAResizeNoProcessTook(t *testing.T) {
	oldPersist := persistTermSize
	t.Cleanup(func() { persistTermSize = oldPersist })
	var kept []waveobj.TermSize
	persistTermSize = func(blockId string, termSize waveobj.TermSize) error {
		kept = append(kept, termSize)
		return nil
	}

	size := waveobj.TermSize{Rows: 41, Cols: 142}
	if err := SendInput("no-such-block", &BlockInputUnion{TermSize: &size}); err != nil {
		t.Fatalf("a resize-only input for a block with no controller should be quiet, got %v", err)
	}
	if len(kept) != 1 || kept[0] != size {
		t.Errorf("kept sizes = %+v, want [%+v]", kept, size)
	}

	if err := SendInput("no-such-block", &BlockInputUnion{InputData: []byte("x")}); err == nil {
		t.Fatal("input for a block with no controller should report an error")
	}
	if len(kept) != 1 {
		t.Errorf("input with no resize kept a size: %+v", kept)
	}
}

func TestSendInputResizeThatCannotBeKeptReportsTheError(t *testing.T) {
	oldPersist := persistTermSize
	t.Cleanup(func() { persistTermSize = oldPersist })
	persistErr := errors.New("store down")
	persistTermSize = func(blockId string, termSize waveobj.TermSize) error { return persistErr }

	size := waveobj.TermSize{Rows: 41, Cols: 142}
	if err := SendInput("no-such-block", &BlockInputUnion{TermSize: &size}); err != persistErr {
		t.Fatalf("err = %v, want the persist error", err)
	}
}

func TestSendInputDataWithoutController(t *testing.T) {
	oldPersist := persistTermSize
	t.Cleanup(func() { persistTermSize = oldPersist })
	persistTermSize = func(blockId string, termSize waveobj.TermSize) error { return nil }

	size := waveobj.TermSize{Rows: 41, Cols: 142}
	err := SendInput("no-such-block", &BlockInputUnion{InputData: []byte("x"), TermSize: &size})
	if err == nil || !strings.Contains(err.Error(), "no controller found") {
		t.Fatalf("err = %v, want the no controller found error", err)
	}
	err = SendInput("no-such-block", &BlockInputUnion{SigName: "SIGINT"})
	if err == nil || !strings.Contains(err.Error(), "no controller found") {
		t.Fatalf("signal err = %v, want the no controller found error", err)
	}
}

func TestAResizeSentWhileTheProcessStartsReachesIt(t *testing.T) {
	sc := MakeShellController("tab", "block", BlockController_Cmd, "").(*ShellController)
	start := waveobj.TermSize{Rows: 24, Cols: 80}
	size := waveobj.TermSize{Rows: 41, Cols: 142}

	// run a050adbc's verifier: the cockpit's resize landed 50ms before its pty took input
	if err := sc.SendInput(&BlockInputUnion{TermSize: &size}); err == nil {
		t.Fatal("a resize before the process takes input should still report an error")
	}
	ch := make(chan *BlockInputUnion, 1)
	sc.attachInputCh(ch, start)

	select {
	case ic := <-ch:
		if ic.TermSize == nil || *ic.TermSize != size {
			t.Errorf("queued input = %+v, want a resize to %+v", ic, size)
		}
	default:
		t.Fatalf("the process started at %+v and never heard the terminal's %+v", start, size)
	}
}

func TestAResizeToTheStartSizeIsNotResent(t *testing.T) {
	sc := MakeShellController("tab", "block", BlockController_Cmd, "").(*ShellController)
	size := waveobj.TermSize{Rows: 41, Cols: 142}
	sc.SendInput(&BlockInputUnion{TermSize: &size})

	ch := make(chan *BlockInputUnion, 1)
	sc.attachInputCh(ch, size)
	if len(ch) != 0 {
		t.Errorf("a process started at the held size was resized again: %+v", <-ch)
	}
}

type captureClient struct {
	mu     sync.Mutex
	events []wps.WaveEvent
}

func (c *captureClient) SendEvent(_ string, event wps.WaveEvent) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.events = append(c.events, event)
}

// A store append can fail (here the file is missing). The chunk must still reach the live terminal, and the
// store error must still reach the caller.
func TestFailedAppendStillPublishesChunk(t *testing.T) {
	cc := &captureClient{}
	prevClient := wps.Broker.GetClient()
	wps.Broker.SetClient(cc)
	t.Cleanup(func() { wps.Broker.SetClient(prevClient) })
	const subscriber = "failed-append-publish"
	wps.Broker.Subscribe(subscriber, wps.SubscriptionRequest{Event: wps.Event_BlockFile, AllScopes: true})
	t.Cleanup(func() { wps.Broker.Unsubscribe(subscriber, wps.Event_BlockFile) })

	// no term file was ever made for this block, so the store append fails
	const blockId = "failed-append-block"
	chunk := []byte("output the store could not keep\r\n")
	err := HandleAppendBlockFile(blockId, wavebase.BlockFile_Term, chunk)
	if err == nil {
		t.Fatal("an append to a missing file must return the store error")
	}

	cc.mu.Lock()
	defer cc.mu.Unlock()
	if len(cc.events) != 1 {
		t.Fatalf("published %d events, want 1", len(cc.events))
	}
	ev := cc.events[0]
	if !ev.HasScope(waveobj.MakeORef(waveobj.OType_Block, blockId).String()) {
		t.Errorf("scopes = %v, want the block's oref", ev.Scopes)
	}
	data, ok := ev.Data.(*wps.WSFileEventData)
	if !ok {
		t.Fatalf("data type = %T, want *wps.WSFileEventData", ev.Data)
	}
	if data.FileOp != wps.FileOp_Append || data.FileName != wavebase.BlockFile_Term || data.ZoneId != blockId {
		t.Errorf("data = %#v, want an append to the block's term file", data)
	}
	if data.Data64 != base64.StdEncoding.EncodeToString(chunk) {
		t.Errorf("published data64 = %q, want the chunk", data.Data64)
	}
}

// The store append queues behind the filestore's single sqlite connection. A holder that keeps it past
// DefaultTimeout (a slow flush commit) used to cost the chunk its place in the scrollback.
func TestAppendBehindASlowStoreIsStored(t *testing.T) {
	ctx := context.Background()
	blockId := uuid.NewString()
	if err := filestore.WFS.MakeFile(ctx, blockId, wavebase.BlockFile_Term, nil, wshrpc.FileOpts{MaxSize: DefaultTermMaxFileSize, Circular: true}); err != nil {
		t.Fatalf("make file: %v", err)
	}
	t.Cleanup(func() { filestore.WFS.DeleteZone(ctx, blockId) })

	held := make(chan struct{})
	go filestore.WithTx(ctx, func(tx *filestore.TxWrap) error {
		close(held)
		time.Sleep(DefaultTimeout + 500*time.Millisecond)
		return nil
	})
	<-held

	chunk := []byte("output written while the store was busy\r\n")
	if err := HandleAppendBlockFile(blockId, wavebase.BlockFile_Term, chunk); err != nil {
		t.Fatalf("append behind a slow store: %v", err)
	}
	_, stored, err := filestore.WFS.ReadFile(ctx, blockId, wavebase.BlockFile_Term)
	if err != nil {
		t.Fatalf("read back: %v", err)
	}
	if string(stored) != string(chunk) {
		t.Errorf("stored = %q, want the chunk", stored)
	}
}
