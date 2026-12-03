// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package remotemode

import (
	"fmt"
	"slices"
	"testing"
)

func listTestAgent(tab, project, state string, since int64) PhoneAgent {
	return PhoneAgent{Tab: tab, Name: tab, Project: project, Runtime: "claude", State: state, Since: since, ORef: liveTestORef(tab)}
}

// listTestRows is the list as "project: row state since[*], ...", with * on a row that waits on the owner.
func listTestRows(l PhoneList) []string {
	var out []string
	for _, p := range l.Projects {
		line := p.Name + ":"
		for _, r := range p.Rows {
			mark := ""
			if r.Waiting {
				mark = "*"
			}
			line += fmt.Sprintf(" %s %s %d%s,", r.Name, r.State, r.Since, mark)
		}
		out = append(out, line)
	}
	return out
}

func TestBuildListOrder(t *testing.T) {
	conductor := listTestAgent("conductor", "waveterm", PhoneIdle, 900)
	conductor.Initiative = &PhoneInitiative{Id: "e1", Title: "phone-app"}
	cases := []struct {
		name    string
		agents  []PhoneAgent
		waiting WaitingList
		want    []string
	}{
		{
			name: "a project's rows go waiting, working, idle, and its check-ins after its questions and prompts",
			agents: []PhoneAgent{
				listTestAgent("idle-old", "waveterm", PhoneIdle, 100), listTestAgent("idle-new", "waveterm", PhoneIdle, 700),
				listTestAgent("busy", "waveterm", PhoneWorking, 50), conductor,
				listTestAgent("prompt", "waveterm", PhonePermission, 800), listTestAgent("dialog", "waveterm", PhoneInput, 850),
				listTestAgent("asker", "waveterm", PhoneAsking, 600),
			},
			waiting: WaitingList{
				Questions:   []WaitingQuestion{{ORef: liveTestORef("asker"), AskId: "a1", Project: "elsewhere", WaitingSince: 600}},
				Initiatives: []WaitingInitiative{{Kind: InitiativeCheckIn, Id: "e1", Title: "phone-app", Project: "waveterm", WaitingSince: 10}},
			},
			want: []string{"waveterm: asker asking 600*, prompt permission 800*, dialog input 850*, conductor check-in 10*, busy working 50, idle-new idle 700, idle-old idle 100,"},
		},
		{
			name: "projects go by the longest wait, then by the most recent activity",
			agents: []PhoneAgent{
				listTestAgent("a", "idle-long-ago", PhoneIdle, 100), listTestAgent("b", "idle-lately", PhoneIdle, 800),
				listTestAgent("c", "at-work", PhoneWorking, 20), listTestAgent("d", "waits-since-500", PhonePermission, 500),
				listTestAgent("e", "waits-since-300", PhonePermission, 300), listTestAgent("f", "waits-since-300", PhonePermission, 900),
			},
			want: []string{
				"waits-since-300: e permission 300*, f permission 900*,", "waits-since-500: d permission 500*,",
				"at-work: c working 20,", "idle-lately: b idle 800,", "idle-long-ago: a idle 100,",
			},
		},
		{
			name:   "what belongs to no listed agent gets a row of its own in its project",
			agents: []PhoneAgent{listTestAgent("busy", "waveterm", PhoneWorking, 50)},
			waiting: WaitingList{
				Questions:   []WaitingQuestion{{ORef: "block:worker", AskId: "a1", Source: "t-4", Project: "waveterm", WaitingSince: 600}},
				Initiatives: []WaitingInitiative{{Kind: InitiativeDone, Id: "e9", Title: "vault-tidy", Project: "vault", WaitingSince: 700}},
			},
			want: []string{"waveterm: t-4 asking 600*, busy working 50,", "vault: vault-tidy done 700*,"},
		},
		{
			// the question is its lead's, or was just answered: the waiting list has none
			name:   "an asking agent with no question for the owner is not waiting on them",
			agents: []PhoneAgent{listTestAgent("child", "waveterm", PhoneAsking, 600), listTestAgent("prompt", "waveterm", PhonePermission, 800)},
			want:   []string{"waveterm: prompt permission 800*, child asking 600,"},
		},
	}
	for _, c := range cases {
		if got := listTestRows(BuildList(c.waiting, c.agents)); !slices.Equal(got, c.want) {
			t.Errorf("%s:\n got %q\nwant %q", c.name, got, c.want)
		}
	}
}

func TestBuildListRowHoldsWhatWaits(t *testing.T) {
	conductor := listTestAgent("conductor", "waveterm", PhoneAsking, 400)
	conductor.Initiative = &PhoneInitiative{Id: "e1", Title: "phone-app"}
	list := BuildList(WaitingList{
		Questions: []WaitingQuestion{
			{ORef: conductor.ORef, AskId: "a1", Source: "agent", Project: "elsewhere", Runtime: "", WaitingSince: 400},
			{ORef: "block:worker", AskId: "a2", Source: "t-4", Project: "waveterm", Runtime: "codex", WaitingSince: 500},
		},
		Initiatives: []WaitingInitiative{{Kind: InitiativeCheckIn, Id: "e1", Title: "phone-app", Project: "waveterm", WaitingSince: 10}},
	}, []PhoneAgent{conductor})
	if len(list.Projects) != 1 || len(list.Projects[0].Rows) != 2 {
		t.Fatalf("want one project with two rows, got %q", listTestRows(list))
	}
	both, alone := list.Projects[0].Rows[0], list.Projects[0].Rows[1]
	if both.Agent == nil || both.Agent.Tab != "conductor" || both.Initiative == nil || both.Question == nil {
		t.Fatalf("the conductor's row = %+v, want its chat, question and check-in", both)
	}
	// the answer screen names the agent as its row does
	if q := both.Question; q.AskId != "a1" || q.Source != "conductor" || q.Project != "waveterm" || q.Runtime != "claude" {
		t.Errorf("the conductor's question = %+v", q)
	}
	if alone.Agent != nil || alone.Question == nil || alone.Question.AskId != "a2" || alone.Runtime != "codex" {
		t.Errorf("the unlisted agent's row = %+v, want its question and no chat", alone)
	}
}
