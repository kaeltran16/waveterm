// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package remotemode

import (
	"reflect"
	"testing"

	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

func TestBuildWaiting(t *testing.T) {
	q := []baseds.AgentAskQuestion{{Question: "Which?", Header: "Pick", Options: []baseds.AgentAskOption{{Label: "A"}}}}
	items := []wshrpc.AttentionItem{
		{Kind: jarvis.AttentionRunLandHeld, Key: "held:r1", Source: "Ship it", ChannelName: "arc", Text: "Run held", Reason: "merge conflict in go.mod", WaitingSince: 100},
		{Kind: jarvis.AttentionInitiativeCheckIn, Key: "initiative-checkin:e1", EffortOID: "e1", Source: "phone-app", Text: "grew from 4 to 7 chunks. Keep going?", Why: "3 landed", WaitingSince: 60},
		{Kind: jarvis.AttentionInitiativeDone, Key: "initiative-done:e2", EffortOID: "e2", Source: "vault-tidy", Text: "done on main, 5 chunks", Why: "Every note has a home.", WaitingSince: 70},
		{Kind: jarvis.AttentionInitiativeReview, Key: "initiative-review:e1", EffortOID: "e1", Source: "parser", Text: "done line met. Review the branch and merge.", Reason: "synced with main 3m ago", WaitingSince: 80},
		{Kind: jarvis.AttentionEscalation, Key: "esc:m1", AskORef: "block:escalated", Source: "worker-9", ChannelName: "arc", WaitingSince: 5},
		{Kind: jarvis.AttentionAsk, Key: "ask:block:new", AskORef: "block:new", Source: "worker-2", ChannelName: "arc", WaitingSince: 1},
		{Kind: jarvis.AttentionAsk, Key: "ask:block:gone", AskORef: "block:gone", Source: "worker-3", ChannelName: "arc"},
		{Kind: jarvis.AttentionAsk, Key: "ask:block:solo", AskORef: "block:solo", Source: "agent", WaitingSince: 2},
		{Kind: "unverified", Key: "unv:r2", Source: "Fix login", ChannelName: "web", Text: "Run finished unverified", WaitingSince: 50},
		// the phone draws its own permission rows, and the lead's items are not the owner's
		{Kind: jarvis.AttentionAgentPermission, Key: "permission:block:a", Source: "agent", Text: "Allow this command? ls"},
		{Kind: jarvis.AttentionAgentTrust, Key: "trust:block:b", Source: "agent"},
		{Kind: jarvis.AttentionAgentDialog, Key: "dialog:block:c", Source: "agent"},
		{Kind: jarvis.AttentionDagBlocked, Key: "dag-blocked:d1", Source: "Ship auth", ChannelName: "arc", Text: "t-1 failed", LeadHas: true},
		{Kind: jarvis.AttentionDagBlocked, Key: "dag-blocked:d2", Source: "Ship search", ChannelName: "arc", Text: "t-2 failed", WaitingSince: 40},
		{Kind: jarvis.AttentionChunkBlocked, Key: "chunk:effort:e1:links", EffortOID: "e1", Source: "parser", Text: "links", WaitingSince: 30},
	}
	asks := map[string]agentask.PendingAsk{
		"block:new":       {AskId: "a-new", Questions: q, Ts: 300},
		"block:solo":      {AskId: "a-solo", Questions: q, Ts: 200, Prose: true},
		"block:escalated": {AskId: "a-esc", Questions: q, Ts: 250},
	}
	asker := func(oref string) WaitingAsker {
		return map[string]WaitingAsker{
			"block:new":  {Name: "t-4", Runtime: "pi", Project: "c261832b-t-4"},
			"block:solo": {Name: "notes-codex", Runtime: "codex", Project: "waveterm"},
		}[oref]
	}
	initiativeProject := func(oid string) string { return map[string]string{"e1": "waveterm", "e2": "vault"}[oid] }

	got := BuildWaiting(items, asks, asker, initiativeProject)

	want := WaitingList{
		Questions: []WaitingQuestion{
			{Key: "ask:block:escalated", ORef: "block:escalated", AskId: "a-esc", Source: "worker-9", Project: "arc", WaitingSince: 250, Questions: q},
			{Key: "ask:block:new", ORef: "block:new", AskId: "a-new", Source: "worker-2", Project: "arc", Runtime: "pi", WaitingSince: 300, Questions: q},
			{Key: "ask:block:solo", ORef: "block:solo", AskId: "a-solo", Source: "notes-codex", Project: "waveterm", Runtime: "codex", WaitingSince: 200, Prose: true, Questions: q},
		},
		Initiatives: []WaitingInitiative{
			{Key: "initiative-checkin:e1", Kind: "check-in", Id: "e1", Title: "phone-app", Project: "waveterm", WaitingSince: 60, Line: "phone-app grew from 4 to 7 chunks. Keep going?", Note: "Nothing new starts until you answer."},
			{Key: "initiative-done:e2", Kind: "done", Id: "e2", Title: "vault-tidy", Project: "vault", WaitingSince: 70, Line: "vault-tidy done on main, 5 chunks", Note: "Every note has a home."},
		},
		Shown: []WaitingShown{
			{Key: "held:r1", Kind: jarvis.AttentionRunLandHeld, Title: "Ship it", Project: "arc", WaitingSince: 100, Reason: "merge conflict in go.mod"},
			{Key: "initiative-review:e1", Kind: jarvis.AttentionInitiativeReview, Title: "parser", Project: "waveterm", WaitingSince: 80, Reason: "done line met. Review the branch and merge."},
			{Key: "unv:r2", Kind: "unverified", Title: "Fix login", Project: "web", WaitingSince: 50, Reason: "Run finished unverified"},
			{Key: "dag-blocked:d2", Kind: jarvis.AttentionDagBlocked, Title: "Ship search", Project: "arc", WaitingSince: 40, Reason: "t-2 failed"},
			{Key: "chunk:effort:e1:links", Kind: jarvis.AttentionChunkBlocked, Title: "parser", Project: "waveterm", WaitingSince: 30, Reason: "links"},
		},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("got\n%+v\nwant\n%+v", got, want)
	}
}
