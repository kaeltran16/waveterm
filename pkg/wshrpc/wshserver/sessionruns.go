// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"fmt"
	"log"
	"path"
	"path/filepath"

	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wconfig"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const (
	sessionRole_Lead   = "lead"
	sessionRole_Worker = "worker"
	sessionRole_Review = "review"
)

type sessionRunLink struct {
	RunId      string
	ChannelId  string
	TaskId     string
	Role       string
	StageRunId string
}

// runLinkOf places a run launched under a session: the lead of an orchestrator run, or a child working one of
// its dag's tasks, or a stage session judging the whole dag. A plain run, or a child whose dag is gone, is not placed.
func runLinkOf(run *waveobj.Run, dag *waveobj.TaskGroup) (sessionRunLink, bool) {
	if run.DagORef != "" && dag != nil {
		if dag.RunID == run.OID {
			return sessionRunLink{RunId: run.OID, ChannelId: run.ChannelOID, Role: sessionRole_Lead}, true
		}
		link := sessionRunLink{RunId: dag.RunID, ChannelId: dag.ChannelId, TaskId: run.TaskId, Role: sessionRole_Worker}
		if run.StageRole != "" {
			// a plan reviewer or final verifier works no task: its stage is its place in the run
			link.Role, link.StageRunId = run.StageRole, run.OID
			return link, true
		}
		if run.Review {
			link.Role = sessionRole_Review
		}
		if link.TaskId == "" {
			// launched before the task was recorded on the run: only the task's current links place it
			for _, t := range dag.Tasks {
				if t.RunID == run.OID {
					link.TaskId = t.ID
					break
				}
				if t.ReviewRunID == run.OID {
					link.TaskId, link.Role = t.ID, sessionRole_Review
					break
				}
			}
		}
		return link, true
	}
	if run.Mode == jarvis.RunMode_Orchestrator {
		return sessionRunLink{RunId: run.OID, ChannelId: run.ChannelOID, Role: sessionRole_Lead}, true
	}
	return sessionRunLink{}, false
}

// isRunAgent reports whether a session's run role makes it a run's agent rather than the user's own session.
func isRunAgent(role string) bool {
	return role != "" && role != sessionRole_Lead
}

// isStrayRunAgent reports whether a session is a run's agent by its prompt yet links to no run: its run is in
// another app's store (a dev app's run seen from the packaged app) or gone, so no run entry can hold it.
func isStrayRunAgent(s wshrpc.SessionActivity) bool {
	return s.RunAgent && s.RunId == ""
}

// runsBySession maps each requested id to the run launched under it, as its current session, an earlier lead
// session or a consult session. It matches in memory against every run: All time names every session ever kept,
// more than one SQL statement may bind, and the shared read re-decodes only the runs written since the last one.
func runsBySession(ctx context.Context, ids []string) (map[string]*waveobj.Run, error) {
	if len(ids) == 0 {
		return map[string]*waveobj.Run{}, nil
	}
	runs, err := wstore.GetAllRunsShared(ctx)
	if err != nil {
		return nil, fmt.Errorf("loading runs by session: %w", err)
	}
	want := make(map[string]bool, len(ids))
	for _, id := range ids {
		want[id] = true
	}
	out := make(map[string]*waveobj.Run, len(runs))
	for _, r := range runs {
		if want[r.SessionId] {
			out[r.SessionId] = r
		}
		for _, id := range r.LeadSessionIds {
			if want[id] {
				out[id] = r
			}
		}
		for _, c := range r.ConsultSessions {
			if want[c.SessionId] {
				out[c.SessionId] = r
			}
		}
	}
	return out, nil
}

// projectNames names the project a folder belongs to, looking each distinct folder up once. Its counterpart for what
// the frontend names itself is projectLabel in frontend/app/view/agents/projectlabel.ts, which follows the same rule
// but cannot read a worktree's .git file.
type projectNames struct {
	registered map[string]string // projectKey of a registered path -> the project's name
	channels   map[string]string // channel oid -> its project path
	byFolder   map[string]string
}

// loadProjectNames reads the registry and the channels. A failed read is logged and names fall back to the rest.
func loadProjectNames(ctx context.Context) *projectNames {
	p := &projectNames{registered: map[string]string{}, channels: map[string]string{}, byFolder: map[string]string{}}
	m, cerrs := wconfig.ReadWaveHomeConfigFile(wconfig.ProjectsFile)
	if len(cerrs) > 0 {
		log.Printf("sessions: reading the registered projects: %v", cerrs[0])
	}
	for name := range m {
		key := projectKey(m.GetMap(name).GetString("path", ""))
		// of two projects at one path the frontend takes the first by name, the order the registry is sent in
		if cur, ok := p.registered[key]; key != "" && (!ok || name < cur) {
			p.registered[key] = name
		}
	}
	chans, err := wstore.GetChannelsShared(ctx)
	if err != nil {
		log.Printf("sessions: loading the channels that name runs' projects: %v", err)
	}
	for _, ch := range chans {
		p.channels[ch.OID] = ch.ProjectPath
	}
	return p
}

// nameOf is the registered project whose path is or contains folder, the most specific winning, else the one that
// contains the main checkout of the linked worktree folder lies in, else the folder's own name.
func (p *projectNames) nameOf(folder string) string {
	if folder == "" {
		return ""
	}
	if name, ok := p.byFolder[folder]; ok {
		return name
	}
	name := p.registeredFor(folder)
	if name == "" {
		name = p.registeredFor(mainRepoPath(folder))
	}
	if name == "" {
		name = filepath.Base(folder)
	}
	p.byFolder[folder] = name
	return name
}

func (p *projectNames) registeredFor(folder string) string {
	for key := projectKey(folder); ; {
		if name, ok := p.registered[key]; ok {
			return name
		}
		parent := path.Dir(key)
		if parent == key {
			return ""
		}
		key = parent
	}
}

// linkSessionsToRuns names each session's project and stamps each session an orchestrator run launched with its place
// in that run, and a brainstorm's one-shot builder check or judge with its own run and stage role. A session of any
// run belongs to the project of the run's channel: the run's tree can be outside the repo, or gone.
func linkSessionsToRuns(ctx context.Context, sessions []wshrpc.SessionActivity) error {
	projects := loadProjectNames(ctx)
	ids := make([]string, 0, len(sessions))
	for i, s := range sessions {
		ids = append(ids, s.ID)
		sessions[i].ProjectName = projects.nameOf(s.ProjectPath)
	}
	bySession, err := runsBySession(ctx, ids)
	if err != nil {
		return err
	}
	dags := map[string]*waveobj.TaskGroup{}
	for i := range sessions {
		run := bySession[sessions[i].ID]
		if run == nil {
			continue
		}
		if name := projects.nameOf(projects.channels[run.ChannelOID]); name != "" {
			sessions[i].ProjectName = name
		}
		var dag *waveobj.TaskGroup
		if run.DagORef != "" {
			var ok bool
			if dag, ok = dags[run.DagORef]; !ok {
				if dag, err = wstore.GetDag(ctx, run.DagORef); err != nil {
					log.Printf("sessions: loading dag %s of run %s: %v", run.DagORef, run.OID, err)
					dag = nil
				}
				dags[run.DagORef] = dag
			}
		}
		link, ok := runLinkOf(run, dag)
		if !ok {
			if !jarvis.IsBrainstormSession(run) {
				continue
			}
			// a brainstorm's one-shot builder check or judge has no dag: its own run is its place
			link = sessionRunLink{RunId: run.OID, ChannelId: run.ChannelOID, Role: run.StageRole}
		}
		sessions[i].RunId, sessions[i].ChannelId = link.RunId, link.ChannelId
		sessions[i].TaskId, sessions[i].Role, sessions[i].StageRunId = link.TaskId, link.Role, link.StageRunId
	}
	return nil
}

// linkConductorWorkers files each conductor's worker session under its initiative, by the session its worker-started
// event recorded. A session that conducted an initiative itself keeps that link.
func linkConductorWorkers(sessions []wshrpc.SessionActivity, efforts []*waveobj.Effort) {
	byWorker := map[string]string{}
	for _, e := range efforts {
		for _, ev := range e.Events {
			if ev.Kind == jarvis.EffortEvent_WorkerStarted && ev.Session != "" {
				byWorker[ev.Session] = e.OID
			}
		}
	}
	for i := range sessions {
		if oid, ok := byWorker[sessions[i].ID]; ok && sessions[i].ConductorEffort == "" {
			sessions[i].ConductorEffort, sessions[i].ConductorWorker = oid, true
		}
	}
}
