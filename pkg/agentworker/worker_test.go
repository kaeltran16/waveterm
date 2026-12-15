// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentworker

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// seedWorker stores a tab and its block with the given meta, returning their ids.
func seedWorker(t *testing.T, tabMeta, blockMeta waveobj.MetaMapType) (tabId, blockId string) {
	t.Helper()
	ctx := context.Background()
	tab := &waveobj.Tab{OID: uuid.NewString(), Meta: tabMeta}
	block := &waveobj.Block{OID: uuid.NewString(), ParentORef: waveobj.MakeORef(waveobj.OType_Tab, tab.OID).String(), Meta: blockMeta}
	tab.BlockIds = []string{block.OID}
	if err := wstore.DBInsert(ctx, block); err != nil {
		t.Fatal(err)
	}
	if err := wstore.DBInsert(ctx, tab); err != nil {
		t.Fatal(err)
	}
	return tab.OID, block.OID
}

// isolateGate gives the test an empty book, no learned peaks and a free-memory reading it sets through the returned
// function; it starts unlimited.
func isolateGate(t *testing.T) (setFree func(uint64)) {
	t.Helper()
	t.Cleanup(memgate.SetStoreDirForTest(t.TempDir()))
	free := ^uint64(0)
	t.Cleanup(memgate.SetFreeForTest(func() (uint64, error) { return free, nil }))
	if n := memgate.LiveClaimsForTest(); n != 0 {
		t.Fatalf("the gate's book holds %d claims before the test", n)
	}
	return func(v uint64) { free = v }
}

func TestAdmitRefusalNamesFreeNeedAndEachHolder(t *testing.T) {
	setFree := isolateGate(t)
	runWorker, ok := memgate.TryAdmit(memgate.Request{Tag: memgate.Tag{RunId: "run-1", TaskId: "t-3", Role: memgate.RoleWorker}})
	if !ok {
		t.Fatal("an empty book must admit")
	}
	t.Cleanup(runWorker.Release)
	agentWorker, err := Admit(t.TempDir(), "tab-held", memgate.RoleWorker)
	if err != nil {
		t.Fatalf("Admit with room: %v", err)
	}
	t.Cleanup(agentWorker.Release)
	// the two claims are still starting, so they owe 1 + 3.5 GB of the 6 GB free
	setFree(6 << 30)
	before := memgate.LiveClaimsForTest()

	claim, err := Admit(t.TempDir(), "tab-new", memgate.RoleWorker)
	if err == nil {
		claim.Release()
		t.Fatal("want a refusal: a worker needs 3.5 GB and 1.5 GB is free")
	}
	if claim != nil {
		t.Error("a refusal returned a claim")
	}
	for _, want := range []string{"memory is short", "1.5 GB free", "3.5 GB", "run run-1 task t-3", "worker tab-held"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("refusal %q does not name %q", err, want)
		}
	}
	if after := memgate.LiveClaimsForTest(); after != before {
		t.Errorf("the refusal left a claim: book went from %d to %d", before, after)
	}
}

func TestAdmitSizesAndTagsByRole(t *testing.T) {
	setFree := isolateGate(t)
	cwd := t.TempDir()
	for _, role := range []string{memgate.RoleWorker, memgate.RoleLead} {
		holder, err := Admit(cwd, "tab-"+role, role)
		if err != nil {
			t.Fatalf("Admit %s with room: %v", role, err)
		}
		t.Cleanup(holder.Release)
	}
	// both are still starting and owe their estimates: 3.5 GB (worker) + 1 GB (lead)
	setFree(5 << 30)

	_, err := Admit(cwd, "tab-new", memgate.RoleWorker)
	if err == nil {
		t.Fatal("want a worker refusal: it needs 3.5 GB and 0.5 GB is free")
	}
	for _, want := range []string{"0.5 GB free", "3.5 GB", "worker tab-worker", "lead tab-lead", "(1.0 GB)"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("worker refusal %q does not name %q", err, want)
		}
	}
	_, err = Admit(cwd, "tab-new", memgate.RoleLead)
	if err == nil {
		t.Fatal("want a lead refusal: it needs 1 GB and 0.5 GB is free")
	}
	if !strings.Contains(err.Error(), "1.0 GB") || strings.Contains(err.Error(), "3.5 GB free") {
		t.Errorf("lead refusal %q should be sized on the lead's 1 GB", err)
	}
}

// beside a starting worker that reserves one core and 3.5 GB
func TestAdmitOnShortCoresOrMemory(t *testing.T) {
	const unlimited = ^uint64(0)
	for _, tc := range []struct {
		name       string
		role       string
		free       uint64
		peak       uint64 // learned, 0 = the role's default
		millicores uint64 // learned, 0 = the role's default
		cores      int
		outside    uint64 // millicores used outside Arc's agents and runs
		short      string // the resource a refusal names
		want       string // the whole refusal; "" = admitted
	}{
		{"worker, cores short", memgate.RoleWorker, unlimited, 0, 0, 1, 0, memgate.ResourceCPU, "cpu is busy: 0.0 of 1 cores free (0.0 used outside Arc's agents and runs), the worker needs 1"},
		{"worker, cores short to load outside", memgate.RoleWorker, unlimited, 0, 900, 12, 10400, memgate.ResourceCPU, "cpu is busy: 0.6 of 12 cores free (10.4 used outside Arc's agents and runs), the worker needs 0.9"},
		{"worker that needs little, cores short", memgate.RoleWorker, unlimited, 0, 40, 1, 0, memgate.ResourceCPU, "cpu is busy: 0.0 of 1 cores free (0.0 used outside Arc's agents and runs), the worker needs under 0.1"},
		{"lead, cores short", memgate.RoleLead, unlimited, 0, 0, 1, 0, "", ""},
		{"lead that needs little, memory short", memgate.RoleLead, 0, 20 << 20, 0, 1, 500, memgate.ResourceMemory, "memory is short: 0.0 GB free, the lead needs under 0.1 GB; held by worker tab-held (3.5 GB)"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			setFree := isolateGate(t)
			t.Cleanup(memgate.SetCoresForTest(tc.cores))
			t.Cleanup(memgate.SetOutsideForTest(tc.outside))
			holder, err := Admit(t.TempDir(), "tab-held", memgate.RoleWorker)
			if err != nil {
				t.Fatalf("an empty book must admit: %v", err)
			}
			t.Cleanup(holder.Release)
			setFree(tc.free)
			cwd := t.TempDir()
			key := memgate.Key{Project: orchestrate.MemProjectKey(cwd), Role: tc.role}
			memgate.Record(key, tc.peak)
			memgate.RecordMillicores(key, tc.millicores)

			claim, err := Admit(cwd, "tab-new", tc.role)
			t.Cleanup(claim.Release)
			got := ""
			if err != nil {
				got = err.Error()
			}
			if got != tc.want {
				t.Fatalf("refusal %q, want %q", got, tc.want)
			}
			// a caller reads what was short and asked for without parsing the words
			var refusal *GateRefusal
			if errors.As(err, &refusal) != (tc.want != "") {
				t.Fatalf("a typed refusal: %v, want one exactly when refused", refusal)
			}
			if refusal != nil && (refusal.Key != key || refusal.Resource != tc.short) {
				t.Errorf("refused %+v on %q, want %+v on %q", refusal.Key, refusal.Resource, key, tc.short)
			}
		})
	}
}

func TestBoundClaimCacheExpiryIsTranscriptWriteTimePlusFiveMinutes(t *testing.T) {
	transcript := filepath.Join(t.TempDir(), "session.jsonl")
	_, blockId := seedWorker(t, waveobj.MetaMapType{}, waveobj.MetaMapType{waveobj.MetaKey_AgentTranscriptPath: transcript})

	if _, ok := blockCacheExpiry(blockId); ok {
		t.Fatal("no transcript written yet: want the expiry unknown")
	}
	if err := os.WriteFile(transcript, []byte("{}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	wrote := time.Now().Add(-90 * time.Second).Truncate(time.Second)
	if err := os.Chtimes(transcript, wrote, wrote); err != nil {
		t.Fatal(err)
	}
	got, ok := blockCacheExpiry(blockId)
	if !ok || !got.Equal(wrote.Add(5*time.Minute)) {
		t.Fatalf("expiry = %v, %v; want %v, true", got, ok, wrote.Add(5*time.Minute))
	}

	_, noPathBlock := seedWorker(t, waveobj.MetaMapType{}, waveobj.MetaMapType{})
	if _, ok := blockCacheExpiry(noPathBlock); ok {
		t.Error("a block that reported no transcript: want the expiry unknown")
	}
}

func TestBindGivesTheClaimACacheExpiry(t *testing.T) {
	isolateGate(t)
	claim, err := Admit(t.TempDir(), "tab-1", memgate.RoleWorker)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(claim.Release)
	if memgate.HasCacheExpiryForTest(claim) {
		t.Fatal("a fresh claim has no cache expiry")
	}
	Bind(claim, uuid.NewString())
	if !memgate.HasCacheExpiryForTest(claim) {
		t.Error("a bound claim learns its cache expiry, so the loop can end a pause before it")
	}
}

func TestPublishStatusReadsHarnessCwdAndTranscriptFromMeta(t *testing.T) {
	// a working status is a turn starting (start or resume sends its prompt), so it carries the turn-start hook the
	// working line counts from; boot's idle for a stopped worker starts no turn
	tests := []struct {
		state, hook string
	}{
		{baseds.AgentState_Idle, ""},
		{baseds.AgentState_Working, baseds.AgentHook_UserPromptSubmit},
	}
	for _, tc := range tests {
		t.Run(tc.state, func(t *testing.T) {
			_, blockId := seedWorker(t,
				waveobj.MetaMapType{"session:agent": "pi"},
				waveobj.MetaMapType{waveobj.MetaKey_CmdCwd: "/work/proj", waveobj.MetaKey_AgentTranscriptPath: "/t/s.jsonl"})

			at := time.UnixMilli(1_700_000_000_000)
			if err := PublishStatus(context.Background(), blockId, tc.state, at); err != nil {
				t.Fatalf("PublishStatus: %v", err)
			}
			oref := waveobj.MakeORef(waveobj.OType_Block, blockId).String()
			events := wps.Broker.ReadEventHistory(wps.Event_AgentStatus, oref, 1)
			if len(events) != 1 {
				t.Fatalf("want one retained agent:status for the block, got %d", len(events))
			}
			got, ok := events[0].Data.(baseds.AgentStatusData)
			if !ok {
				t.Fatalf("event data is %T, want baseds.AgentStatusData", events[0].Data)
			}
			if got.State != tc.state || got.Agent != "pi" || got.Cwd != "/work/proj" || got.TranscriptPath != "/t/s.jsonl" || got.ORef != oref || got.Ts != at.UnixMilli() {
				t.Errorf("published %+v, want %s pi at /work/proj with the transcript, as of %d", got, tc.state, at.UnixMilli())
			}
			if got.Hook != tc.hook {
				t.Errorf("published hook %q, want %q", got.Hook, tc.hook)
			}
		})
	}
}

func TestParentOfAndNoticeOwedRoundTripThroughMeta(t *testing.T) {
	ctx := context.Background()
	tabId, blockId := seedWorker(t, waveobj.MetaMapType{MetaParentTab: "parent-tab"}, waveobj.MetaMapType{})
	plainTab, plainBlock := seedWorker(t, waveobj.MetaMapType{}, waveobj.MetaMapType{})

	tab, err := wstore.DBMustGet[*waveobj.Tab](ctx, tabId)
	if err != nil {
		t.Fatal(err)
	}
	if got := ParentOf(tab); got != "parent-tab" {
		t.Errorf("ParentOf a worker's tab = %q, want parent-tab", got)
	}
	plain, err := wstore.DBMustGet[*waveobj.Tab](ctx, plainTab)
	if err != nil {
		t.Fatal(err)
	}
	if got := ParentOf(plain); got != "" {
		t.Errorf("ParentOf a tab that is not a worker = %q, want empty", got)
	}

	owed := func(id string) bool {
		t.Helper()
		b, err := wstore.DBMustGet[*waveobj.Block](ctx, id)
		if err != nil {
			t.Fatal(err)
		}
		return b.Meta.GetBool(MetaNoticeOwed, false)
	}
	if err := SetNoticeOwed(ctx, blockId, true); err != nil {
		t.Fatal(err)
	}
	if !owed(blockId) || owed(plainBlock) {
		t.Error("SetNoticeOwed(true) must mark only its block")
	}
	if err := SetNoticeOwed(ctx, blockId, false); err != nil {
		t.Fatal(err)
	}
	if owed(blockId) {
		t.Error("SetNoticeOwed(false) must clear the mark")
	}
}
