// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package minijudge

import (
	"slices"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

const testSession = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0"

// useDataDir points the store at a fresh data dir and records every update it publishes.
func useDataDir(t *testing.T) *[]string {
	t.Helper()
	old := wavebase.DataHome_VarCache
	wavebase.DataHome_VarCache = t.TempDir()
	t.Cleanup(func() { wavebase.DataHome_VarCache = old })
	var published []string
	oldPublish := publishUpdate
	publishUpdate = func(blockId string) { published = append(published, blockId) }
	t.Cleanup(func() { publishUpdate = oldPublish })
	return &published
}

func TestStoreListsASessionsRecordsOldestFirst(t *testing.T) {
	published := useDataDir(t)
	for _, rec := range []*wshrpc.JudgeRecord{
		{Id: "b", Session: testSession, BlockId: "blk-1", AskedTs: 300, State: wshrpc.JudgeState_Done},
		{Id: "a", Session: testSession, BlockId: "blk-1", AskedTs: 100, State: wshrpc.JudgeState_Failed},
		{Id: "c", Session: testSession, BlockId: "blk-2", AskedTs: 200, State: wshrpc.JudgeState_Picking},
		{Id: "z", Session: "other-session", BlockId: "blk-9", AskedTs: 50, State: wshrpc.JudgeState_Picking},
	} {
		if err := Save(rec); err != nil {
			t.Fatalf("Save(%s): %v", rec.Id, err)
		}
	}
	recs, err := List(testSession)
	if err != nil {
		t.Fatalf("List: %v", err)
	}
	var ids []string
	for _, r := range recs {
		ids = append(ids, r.Id)
	}
	if !slices.Equal(ids, []string{"a", "c", "b"}) {
		t.Fatalf("List = %v, want a, c, b", ids)
	}
	if !slices.Equal(*published, []string{"blk-1", "blk-1", "blk-2", "blk-9"}) {
		t.Fatalf("published %v, want one update per write, to the record's block", *published)
	}
	all, err := ListAll()
	if err != nil || len(all) != 4 {
		t.Fatalf("ListAll = %d records, %v; want all 4", len(all), err)
	}
}

func TestStoreSaveReplacesAndGetReads(t *testing.T) {
	useDataDir(t)
	rec := &wshrpc.JudgeRecord{Id: "a", Session: testSession, AskedTs: 1, State: wshrpc.JudgeState_Picking}
	if err := Save(rec); err != nil {
		t.Fatal(err)
	}
	rec.State, rec.PickTs = wshrpc.JudgeState_Checking, 42
	if err := Save(rec); err != nil {
		t.Fatal(err)
	}
	got, err := Get(testSession, "a")
	if err != nil || got.State != wshrpc.JudgeState_Checking || got.PickTs != 42 {
		t.Fatalf("Get = %+v, %v; want the second write", got, err)
	}
	if recs, _ := List(testSession); len(recs) != 1 {
		t.Fatalf("List = %d records after a rewrite, want 1", len(recs))
	}
}

func TestStoreEmptySessionAndMissingPick(t *testing.T) {
	useDataDir(t)
	recs, err := List(testSession)
	if err != nil || len(recs) != 0 {
		t.Fatalf("List of a session with no judges = %v, %v; want none and no error", recs, err)
	}
	if pick, err := ReadPick(testSession, "a"); err != nil || pick != "" {
		t.Fatalf("ReadPick before the judge wrote it = %q, %v; want empty and no error", pick, err)
	}
}

func TestStoreCutRoundTrips(t *testing.T) {
	useDataDir(t)
	if err := WriteCut(testSession, "a", "user: why is it slow?\n"); err != nil {
		t.Fatal(err)
	}
	if got, err := ReadCut(testSession, "a"); err != nil || got != "user: why is it slow?\n" {
		t.Fatalf("ReadCut = %q, %v", got, err)
	}
}

func TestStoreRefusesAPathLikeSession(t *testing.T) {
	useDataDir(t)
	for _, session := range []string{"", "..", "a/b", `a\b`} {
		if err := Save(&wshrpc.JudgeRecord{Id: "a", Session: session}); err == nil {
			t.Errorf("Save with session %q wrote a record", session)
		}
		if _, err := List(session); err == nil {
			t.Errorf("List(%q) did not refuse", session)
		}
	}
}
