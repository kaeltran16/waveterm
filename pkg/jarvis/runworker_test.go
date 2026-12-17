package jarvis

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/jobs"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

func TestStopRunWorkerDisablesRunOnStart(t *testing.T) {
	ctx := context.Background()
	tabId := "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
	blockId := "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
	tab := &waveobj.Tab{OID: tabId, BlockIds: []string{blockId}}
	if err := wstore.DBInsert(ctx, tab); err != nil {
		t.Fatal(err)
	}
	block := &waveobj.Block{OID: blockId, ParentORef: "tab:" + tabId, Meta: waveobj.MetaMapType{waveobj.MetaKey_CmdRunOnStart: true}}
	if err := wstore.DBInsert(ctx, block); err != nil {
		t.Fatal(err)
	}
	oref := waveobj.MakeORef(waveobj.OType_Tab, tabId).String()
	if err := StopRunWorker(ctx, oref); err != nil {
		t.Fatalf("StopRunWorker: %v", err)
	}
	got, err := wstore.DBMustGet[*waveobj.Block](ctx, blockId)
	if err != nil {
		t.Fatal(err)
	}
	if got.Meta[waveobj.MetaKey_CmdRunOnStart] != false {
		t.Fatalf("cmd:runonstart = %#v, want false", got.Meta[waveobj.MetaKey_CmdRunOnStart])
	}
}

func TestStopRunWorkerReturnsRunOnStartPersistenceFailure(t *testing.T) {
	ctx := context.Background()
	oldDestroy := destroyBlockController
	destroyed := false
	destroyBlockController = func(string) { destroyed = true }
	t.Cleanup(func() { destroyBlockController = oldDestroy })
	tabID := "dddddddd-dddd-4ddd-8ddd-dddddddddddd"
	missingBlockID := "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
	if err := wstore.DBInsert(ctx, &waveobj.Tab{OID: tabID, BlockIds: []string{missingBlockID}}); err != nil {
		t.Fatal(err)
	}

	err := StopRunWorker(ctx, waveobj.MakeORef(waveobj.OType_Tab, tabID).String())
	if err == nil || !strings.Contains(err.Error(), missingBlockID) {
		t.Fatalf("stop error = %v, want missing block persistence failure", err)
	}
	if destroyed {
		t.Fatal("controller destroyed before durable runonstart marker persisted")
	}
}

func TestStopRunWorkerErrors(t *testing.T) {
	ctx := context.Background()
	cases := []struct {
		name string
		oref string
	}{
		{name: "malformed", oref: "not-an-oref"},
		{name: "non-tab", oref: waveobj.MakeORef(waveobj.OType_Block, "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb").String()},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			if err := StopRunWorker(ctx, tc.oref); err == nil {
				t.Fatalf("want error for %s", tc.name)
			}
		})
	}
}

// a finished worker's tab can be gone before a cancel or retry reaches it; with no tab nothing is left
// running, so the stop has nothing to do rather than failing the whole cancel.
func TestStopRunWorkerTreatsAMissingTabAsStopped(t *testing.T) {
	ctx := context.Background()
	oref := waveobj.MakeORef(waveobj.OType_Tab, "cccccccc-cccc-4ccc-8ccc-cccccccccccc").String()
	if err := StopRunWorker(ctx, oref); err != nil {
		t.Fatalf("StopRunWorker on a deleted tab: %v, want nil", err)
	}
}

func TestStopRunWorkersJoinsErrors(t *testing.T) {
	ctx := context.Background()
	run := NewRun("g", "ws-1", "/tmp", nil, RunMode_Quick, QuickPlaybook(), 1)
	run.Phases[0].WorkerOrefs = []string{
		"bad-oref-1",
		"bad-oref-2",
	}
	err := StopRunWorkers(ctx, &run)
	if err == nil {
		t.Fatal("want joined error")
	}
	msg := err.Error()
	if !strings.Contains(msg, "bad-oref-1") || !strings.Contains(msg, "bad-oref-2") {
		t.Fatalf("joined error %q missing orefs", msg)
	}
}

// A stop that only clears runonstart is not durable: the block keeps its controller name, so the next
// ResyncController builds a fresh controller and runs the command again (a forced resync does not even
// consult runonstart). Clearing the controller makes resync destroy instead of create.
func TestStopRunWorkerDisarmsTheBlockForResync(t *testing.T) {
	ctx := context.Background()
	tabId := "1a2b3c4d-0001-4000-8000-000000000001"
	blockId := "1a2b3c4d-0002-4000-8000-000000000002"
	if err := wstore.DBInsert(ctx, &waveobj.Tab{OID: tabId, BlockIds: []string{blockId}}); err != nil {
		t.Fatal(err)
	}
	block := &waveobj.Block{OID: blockId, ParentORef: "tab:" + tabId, Meta: waveobj.MetaMapType{
		waveobj.MetaKey_Controller:    "cmd",
		waveobj.MetaKey_CmdRunOnStart: true,
		waveobj.MetaKey_CmdRunOnce:    true,
		waveobj.MetaKey_Cmd:           "claude",
	}}
	if err := wstore.DBInsert(ctx, block); err != nil {
		t.Fatal(err)
	}
	if err := StopRunWorker(ctx, waveobj.MakeORef(waveobj.OType_Tab, tabId).String()); err != nil {
		t.Fatalf("StopRunWorker: %v", err)
	}
	got, err := wstore.DBMustGet[*waveobj.Block](ctx, blockId)
	if err != nil {
		t.Fatal(err)
	}
	// ResyncController reads this with GetString(MetaKey_Controller, "") and returns early on empty
	if name := got.Meta.GetString(waveobj.MetaKey_Controller, ""); name != "" {
		t.Fatalf("controller = %q, want empty so a resync cannot restart the worker", name)
	}
	for _, key := range []string{waveobj.MetaKey_CmdRunOnStart, waveobj.MetaKey_CmdRunOnce} {
		if got.Meta[key] != false {
			t.Fatalf("%s = %#v, want false", key, got.Meta[key])
		}
	}
	// the scrollback the evidence snapshot reads must survive the stop
	if got.Meta.GetString(waveobj.MetaKey_Cmd, "") != "claude" {
		t.Fatalf("stopping a worker must not erase the block's command, got %#v", got.Meta[waveobj.MetaKey_Cmd])
	}
}

// heldJob starts a real job in tabId that runs until its release, and at cleanup releases it and waits for its end.
func heldJob(t *testing.T, tabId string, owned bool) (oid string, release func()) {
	t.Helper()
	gate := filepath.Join(t.TempDir(), "release")
	command := `while [ ! -e '` + filepath.ToSlash(gate) + `' ]; do sleep 0.1; done`
	job := &waveobj.Job{Command: command, Cwd: t.TempDir(), TabId: tabId, Owned: owned, Attached: owned}
	if err := jobs.Start(context.Background(), job, nil, nil); err != nil {
		t.Fatal(err)
	}
	release = func() { os.WriteFile(gate, nil, 0o644) }
	t.Cleanup(func() {
		release()
		jobEnd(t, job.OID)
	})
	return job.OID, release
}

// jobEnd waits for the job's end and returns it.
func jobEnd(t *testing.T, oid string) string {
	t.Helper()
	for deadline := time.Now().Add(20 * time.Second); time.Now().Before(deadline); time.Sleep(50 * time.Millisecond) {
		job, err := jobs.Get(context.Background(), oid)
		if err != nil {
			t.Fatal(err)
		}
		if job.LineState != "" {
			return job.End
		}
	}
	t.Fatalf("job %s did not end", oid)
	return ""
}

// StopRunWorker abandons the worker for good, so its owned jobs stop with it; a disarm (a park, a settle) leaves them
// running for their end line to resume it. A plain job outlives either.
func TestStopRunWorkerStopsTheTabsOwnedJobs(t *testing.T) {
	for _, tc := range []struct {
		name         string
		stop         func(context.Context, string) error
		wantOwnedEnd string
	}{
		{"stop", StopRunWorker, jobs.EndStopped},
		{"disarm", DisarmRunWorker, jobs.EndExited},
	} {
		t.Run(tc.name, func(t *testing.T) {
			ctx := context.Background()
			tabId, blockId := uuid.NewString(), uuid.NewString()
			if err := wstore.DBInsert(ctx, &waveobj.Tab{OID: tabId, BlockIds: []string{blockId}}); err != nil {
				t.Fatal(err)
			}
			if err := wstore.DBInsert(ctx, &waveobj.Block{OID: blockId, ParentORef: "tab:" + tabId}); err != nil {
				t.Fatal(err)
			}
			owned, releaseOwned := heldJob(t, tabId, true)
			plain, releasePlain := heldJob(t, tabId, false)

			if err := tc.stop(ctx, waveobj.MakeORef(waveobj.OType_Tab, tabId).String()); err != nil {
				t.Fatalf("stop: %v", err)
			}
			releaseOwned()
			releasePlain()

			if got := jobEnd(t, owned); got != tc.wantOwnedEnd {
				t.Errorf("owned job ended %q, want %q", got, tc.wantOwnedEnd)
			}
			if got := jobEnd(t, plain); got != jobs.EndExited {
				t.Errorf("plain job ended %q, want it left to exit", got)
			}
		})
	}
}
