// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"log"

	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/remotemode"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

// RemoteAgents is remotemode.AgentsHook: one Agent per roster row.
func RemoteAgents(ctx context.Context) ([]remotemode.Agent, error) {
	facts, err := loadAgentRosterFacts(ctx)
	if err != nil {
		return nil, err
	}
	conductors := map[string]string{}
	for _, tf := range facts.Tabs {
		conductors[tf.Tab.OID] = tf.Tab.Meta.GetString(waveobj.MetaKey_SessionConductor, "")
	}
	rows := buildAgentRoster(facts)
	agents := make([]remotemode.Agent, 0, len(rows))
	conductorOf := map[string]string{} // initiative oid -> its conductor's tab
	leadEffort := map[int]string{}     // agents index -> the initiative its run was started for
	for i := range rows {
		row := &rows[i]
		tpath, err := agentTranscriptPath(ctx, row)
		if err != nil {
			log.Printf("remote agents: transcript path for tab %s: %v\n", row.TabId, err)
			tpath = ""
		}
		run := ownerRun(facts.Runs, row.TabId)
		worker := isRunWorker(run)
		lead := run != nil && run.Mode == jarvis.RunMode_Orchestrator && !worker
		initiative := conductedBy(ctx, conductors[row.TabId], row.TabId)
		if initiative != nil {
			conductorOf[initiative.Id] = row.TabId
		}
		if lead && run.ConductorEffort != "" {
			leadEffort[len(agents)] = run.ConductorEffort
		}
		agents = append(agents, remotemode.Agent{
			TabId:          row.TabId,
			BlockId:        row.blockId,
			Name:           row.Name,
			Project:        row.Project,
			Harness:        row.Harness,
			TranscriptPath: tpath,
			Status:         row.status,
			OpenAsk:        row.openAsk,
			HasStream:      row.hasStream,
			RunWorker:      worker,
			Stopped:        row.State == wshrpc.AgentsState_Stopped,
			Lead:           lead,
			Initiative:     initiative,
			Parent:         row.parentTab,
		})
	}
	// as the desk's tree nests them: a conductor's runs under it
	for i, effort := range leadEffort {
		if tab := conductorOf[effort]; tab != "" && agents[i].Parent == "" {
			agents[i].Parent = tab
		}
	}
	return agents, nil
}

// conductedBy is the initiative effortRef names while tabId is its conductor; a tab keeps the name after another
// conductor replaced it.
func conductedBy(ctx context.Context, effortRef, tabId string) *remotemode.PhoneInitiative {
	if effortRef == "" {
		return nil
	}
	e, err := effortstore.Get(ctx, effortRef)
	if err != nil {
		log.Printf("remote agents: initiative of tab %s: %v\n", tabId, err)
		return nil
	}
	if e.Autonomy == nil || e.Autonomy.Conductor != waveobj.OType_Tab+":"+tabId {
		return nil
	}
	return &remotemode.PhoneInitiative{Id: e.OID, Title: e.Title}
}

// isRunWorker is true for the sessions the engine or a lead started: task workers, task reviewers, stage
// sessions and `wsh jarvis run` children. An orchestrator lead's own run has none of the four, nor does a
// Quick run's agent, so the phone can drive both.
func isRunWorker(run *waveobj.Run) bool {
	return run != nil && (run.TaskId != "" || run.Review || run.StageRole != "" || run.ParentLeadORef != "")
}

// RemoteTranscript is remotemode.TranscriptHook: it drains streamTranscript into send, and returns the
// first error from send or from the stream, nil once ctx is done.
func RemoteTranscript(ctx context.Context, path string, tail int, send func(lines []string) error) error {
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	ch := make(chan wshrpc.RespOrErrorUnion[wshrpc.AgentTranscriptUpdate], 16)
	streamDone := make(chan error, 1)
	go func() {
		streamDone <- streamTranscript(ctx, path, tail, ch)
	}()
	var first error
	// after the first failure, cancel and keep reading until the stream returns: it sends on ch
	// unguarded, so a reader that left would strand it
	fail := func(err error) {
		if first == nil {
			first = err
			cancel()
		}
	}
	for {
		select {
		case msg := <-ch:
			if first != nil {
				continue
			}
			if msg.Error != nil {
				fail(msg.Error)
			} else if err := send(msg.Response.Lines); err != nil {
				fail(err)
			}
		case err := <-streamDone:
			if err != nil {
				fail(err)
			}
			for {
				select {
				case msg := <-ch:
					if first == nil && msg.Error == nil {
						if err := send(msg.Response.Lines); err != nil {
							fail(err)
						}
					}
				default:
					return first
				}
			}
		}
	}
}
