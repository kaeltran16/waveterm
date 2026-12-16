// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package remotemode

import (
	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

// WaitingList is what the cockpit's attention list says waits on the owner: what the phone answers, and what it only
// shows. An agent's permission prompt, or another prompt in its terminal, is not in it.
type WaitingList struct {
	Questions   []WaitingQuestion
	Initiatives []WaitingInitiative
	Shown       []WaitingShown
}

// WaitingQuestion is an agent question the phone can answer.
type WaitingQuestion struct {
	Key          string                    `json:"key"`
	ORef         string                    `json:"oref"`
	AskId        string                    `json:"askid"`
	Source       string                    `json:"source"`
	Project      string                    `json:"project"`
	Runtime      string                    `json:"runtime"`
	WaitingSince int64                     `json:"waitingsince"`
	Prose        bool                      `json:"prose"`
	Questions    []baseds.AgentAskQuestion `json:"questions"`
}

// WaitingInitiative is an autonomous initiative stopped on an action the phone offers.
type WaitingInitiative struct {
	Key          string `json:"key"`
	Kind         string `json:"kind"` // Initiative* constants
	Id           string `json:"id"`
	Title        string `json:"title"`
	Project      string `json:"project"`
	WaitingSince int64  `json:"waitingsince"`
	Line         string `json:"line"`
	Note         string `json:"note"`
}

const (
	InitiativeCheckIn = "check-in" // keep going, or stop
	InitiativeDone    = "done"     // acknowledge

	checkInNote = "Nothing new starts until you answer."
)

// WaitingShown is a waiting item the phone shows but cannot act on.
type WaitingShown struct {
	Key          string `json:"key"`
	Kind         string `json:"kind"`
	Title        string `json:"title"`
	Project      string `json:"project"`
	WaitingSince int64  `json:"waitingsince"`
	Reason       string `json:"reason"`
}

// WaitingAsker is the agent a question came from, as its tab and folder name it; each field is "" when unknown.
type WaitingAsker struct {
	Name, Runtime, Project string
}

// BuildWaiting joins the attention list with the pending asks. A question whose ask is no longer pending is dropped: the
// phone could not answer it. So are an agent's own prompts, which the phone draws from its roster, and what a run's lead
// has, which the owner is not asked about.
func BuildWaiting(items []wshrpc.AttentionItem, asks map[string]agentask.PendingAsk, asker func(oref string) WaitingAsker, initiativeProject func(oid string) string) WaitingList {
	var list WaitingList
	for _, it := range items {
		if it.LeadHas || jarvis.IsAgentAttention(it.Kind) {
			continue
		}
		switch it.Kind {
		case jarvis.AttentionAsk, jarvis.AttentionEscalation:
			if p, ok := asks[it.AskORef]; ok {
				list.Questions = append(list.Questions, waitingQuestion(it, p, asker(it.AskORef)))
			}
		case jarvis.AttentionInitiativeCheckIn:
			list.Initiatives = append(list.Initiatives, waitingInitiative(it, InitiativeCheckIn, checkInNote, initiativeProject))
		case jarvis.AttentionInitiativeDone:
			list.Initiatives = append(list.Initiatives, waitingInitiative(it, InitiativeDone, it.Why, initiativeProject))
		default:
			list.Shown = append(list.Shown, waitingShown(it, initiativeProject))
		}
	}
	return list
}

func waitingQuestion(it wshrpc.AttentionItem, p agentask.PendingAsk, from WaitingAsker) WaitingQuestion {
	q := WaitingQuestion{
		// not the item's own key: an ask keeps this one once it is escalated, so the phone is pushed it once
		Key:          jarvis.AttentionAsk + ":" + it.AskORef,
		ORef:         it.AskORef,
		AskId:        p.AskId,
		Source:       it.Source,
		Project:      it.ChannelName,
		Runtime:      from.Runtime,
		WaitingSince: p.Ts,
		Prose:        p.Prose,
		Questions:    p.Questions,
	}
	if it.ChannelName == "" {
		// a standalone agent, which the attention list does not name
		q.Project = from.Project
		if from.Name != "" {
			q.Source = from.Name
		}
	}
	return q
}

func waitingInitiative(it wshrpc.AttentionItem, kind, note string, project func(oid string) string) WaitingInitiative {
	return WaitingInitiative{
		Key:          it.Key,
		Kind:         kind,
		Id:           it.EffortOID,
		Title:        it.Source,
		Project:      project(it.EffortOID),
		WaitingSince: it.WaitingSince,
		Line:         it.Source + " " + it.Text,
		Note:         note,
	}
}

func waitingShown(it wshrpc.AttentionItem, initiativeProject func(oid string) string) WaitingShown {
	s := WaitingShown{Key: it.Key, Kind: it.Kind, Title: it.Source, Project: it.ChannelName, WaitingSince: it.WaitingSince, Reason: it.Text}
	if it.Kind == jarvis.AttentionRunLandHeld && it.Reason != "" {
		s.Reason = it.Reason
	}
	if it.ChannelName == "" && it.EffortOID != "" {
		s.Project = initiativeProject(it.EffortOID)
	}
	return s
}
