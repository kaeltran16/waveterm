// Copyright 2025, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"fmt"
	"log"
	"os"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentctl"
	"github.com/wavetermdev/waveterm/pkg/agentsessions"
	"github.com/wavetermdev/waveterm/pkg/bgagents"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/panichandler"
	"github.com/wavetermdev/waveterm/pkg/usagestats"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wshutil"
)

func (ws *WshServer) GetSessionGroupCommand(ctx context.Context, data wshrpc.CommandGetSessionGroupData) (*wshrpc.CommandGetSessionGroupRtnData, error) {
	if data.Cwd == "" {
		return nil, fmt.Errorf("cwd is required")
	}
	return resolveSessionGroup(data.Cwd), nil
}

func (ws *WshServer) GetAgentTranscriptCommand(ctx context.Context, data wshrpc.CommandGetAgentTranscriptData) (*wshrpc.CommandGetAgentTranscriptRtnData, error) {
	read := readTranscriptTail
	if data.FromStart {
		read = readTranscriptHead
	}
	path := nativeReadPath(data.Path)
	lines, err := read(path, data.MaxLines)
	if err != nil {
		return nil, fmt.Errorf("reading agent transcript: %w", err)
	}
	if data.OmitImages {
		for i, line := range lines {
			lines[i] = omitImageData(line)
		}
	}
	rtn := &wshrpc.CommandGetAgentTranscriptRtnData{Lines: lines}
	// optional: the lines were read, so a stat lost to a race only leaves the staleness hint off
	if info, err := os.Stat(path); err == nil {
		rtn.ModTs = info.ModTime().UnixMilli()
	}
	return rtn, nil
}

func (ws *WshServer) GetSubagentsCommand(ctx context.Context, data wshrpc.CommandGetSubagentsData) (*wshrpc.CommandGetSubagentsRtnData, error) {
	infos, err := listSubagents(data.Path)
	if err != nil {
		return nil, fmt.Errorf("listing subagents: %w", err)
	}
	return &wshrpc.CommandGetSubagentsRtnData{Subagents: infos}, nil
}

func usageBucketToWire(b usagestats.Bucket) wshrpc.UsageBucket {
	return wshrpc.UsageBucket{
		Harness: b.Harness, Provider: b.Provider, Model: b.Model, Day: b.Day, Session: b.Session,
		Input: b.Input, Output: b.Output, Reasoning: b.Reasoning,
		CacheRead: b.CacheRead, CacheCreate: b.CacheCreate, CacheCreate1h: b.CacheCreate1h,
		ReportedCostUsd: b.ReportedCostUsd, Msgs: b.Msgs,
	}
}

func (ws *WshServer) GetUsageStatsCommand(ctx context.Context, data wshrpc.CommandGetUsageStatsData) (*wshrpc.CommandGetUsageStatsRtnData, error) {
	buckets, metas, err := usagestats.ScanUsage(data.WindowDays)
	if err != nil {
		return nil, fmt.Errorf("scanning usage: %w", err)
	}
	buckets, metas = withKeptUsage(ctx, data.WindowDays, buckets, metas)
	out := make([]wshrpc.UsageBucket, len(buckets))
	for i, b := range buckets {
		out[i] = usageBucketToWire(b)
	}
	sessions, err := usageSessions(ctx, metas)
	if err != nil {
		return nil, fmt.Errorf("linking usage sessions to runs: %w", err)
	}
	return &wshrpc.CommandGetUsageStatsRtnData{Buckets: out, Sessions: sessions, Efforts: usageEfforts(ctx, sessions)}, nil
}

// withKeptUsage keeps what a scan of the last windowDays read and answers with the kept record of that window, so a
// session whose transcript is gone still counts and keeps its title. A failed keep or read is logged and the scan
// alone answers.
func withKeptUsage(ctx context.Context, windowDays int, buckets []usagestats.Bucket, metas []usagestats.SessionMeta) ([]usagestats.Bucket, []usagestats.SessionMeta) {
	if err := usagestats.Keep(ctx, buckets, metas); err != nil {
		log.Printf("usage: answering from the scan alone: %v", err)
		return buckets, metas
	}
	kept, keptMetas, err := usagestats.Kept(ctx, usagestats.WindowStartDay(windowDays))
	if err != nil {
		log.Printf("usage: answering from the scan alone: %v", err)
		return buckets, metas
	}
	return kept, keptMetas
}

func (ws *WshServer) GetRecentSessionsCommand(ctx context.Context, data wshrpc.CommandGetRecentSessionsData) (*wshrpc.CommandGetRecentSessionsRtnData, error) {
	windowDays := data.WindowDays
	if windowDays <= 0 {
		windowDays = agentsessions.IndexWindowDays
	}
	indexed, _ := agentsessions.Indexed(windowDays)
	sessions := make([]agentsessions.SessionInfo, len(indexed))
	for i, s := range indexed {
		sessions[i] = s.Info
	}
	link := func(s []wshrpc.SessionActivity) error { return linkSessionsToRuns(ctx, s) }
	out := recentSessions(sessions, data.Limit, agentsessions.NewDirCheck(statPath), link)
	return &wshrpc.CommandGetRecentSessionsRtnData{Sessions: out}, nil
}

// recentSessions keeps the newest limit sessions (all when limit <= 0) the user can resume: not a run's
// agent (its lead included, and one whose run no store here holds), and not one whose working directory is gone,
// as a landed run's cleaned-up tree is. A link error is logged and the sessions are kept unlinked.
func recentSessions(sessions []agentsessions.SessionInfo, limit int, check *agentsessions.DirCheck, link func([]wshrpc.SessionActivity) error) []wshrpc.SessionInfo {
	var resumable []wshrpc.SessionActivity
	for _, s := range sessions {
		if a := sessionActivityOf(s, check); a.ResumeBlocker == "" {
			resumable = append(resumable, a)
		}
	}
	if err := link(resumable); err != nil {
		log.Printf("recent sessions: %v", err)
	}
	out := []wshrpc.SessionInfo{}
	for _, a := range resumable {
		if a.Role != "" || a.RunAgent {
			continue
		}
		out = append(out, wshrpc.SessionInfo{
			ID: a.ID, Runtime: a.Runtime, ProjectPath: a.ProjectPath, ProjectName: a.ProjectName,
			Branch: a.Branch, Task: a.Task, Model: a.Model, TokensTotal: a.TokensTotal,
			LastActiveTs: a.LastActiveTs, ResumeCommand: a.ResumeCommand,
			TranscriptPath: a.TranscriptPath, ResumeArgs: a.ResumeArgs,
		})
		if len(out) == limit {
			break
		}
	}
	return out
}

func statPath(path string) error {
	_, err := os.Stat(path)
	return err
}

func sessionActivityOf(s agentsessions.SessionInfo, check *agentsessions.DirCheck) wshrpc.SessionActivity {
	evs := make([]wshrpc.SessionEvent, len(s.Events))
	for j, e := range s.Events {
		evs[j] = wshrpc.SessionEvent{Type: e.Type, Ts: e.Ts, Text: e.Text}
	}
	return wshrpc.SessionActivity{
		ID: s.ID, Runtime: s.Runtime, ProjectPath: s.ProjectPath, ProjectName: s.ProjectName,
		Branch: s.Branch, Task: s.Task, Model: s.Model, TokensTotal: s.TokensTotal,
		LastActiveTs: s.LastActiveTs, ResumeCommand: s.ResumeCommand, ResumeArgs: s.ResumeArgs,
		TranscriptPath: s.TranscriptPath,
		Status:         s.Status, StartedTs: s.StartedTs, DurationMs: s.DurationMs, Events: evs,
		ResumeBlocker:   check.Blocker(s.ProjectPath),
		RunAgent:        s.RunAgent,
		ConductorEffort: s.ConductorEffort,
	}
}

// withPinned appends the pinned sessions the window missed.
func withPinned(sessions []agentsessions.SessionInfo, pinned []string) []agentsessions.SessionInfo {
	if len(pinned) == 0 {
		return sessions
	}
	have := make(map[string]bool, len(sessions))
	for _, s := range sessions {
		have[s.Runtime+":"+s.ID] = true
	}
	return append(sessions, agentsessions.PinnedSessions(pinned, have)...)
}

func (ws *WshServer) GetSessionsActivityCommand(ctx context.Context, data wshrpc.CommandGetSessionsActivityData) (*wshrpc.CommandGetSessionsActivityRtnData, error) {
	var sessions []agentsessions.SessionInfo
	complete := true
	if data.All {
		windowDays := data.WindowDays
		if windowDays == 0 {
			windowDays = agentsessions.IndexWindowDays
		}
		var indexed []agentsessions.IndexedSession
		indexed, complete = agentsessions.Indexed(windowDays)
		for _, s := range indexed {
			sessions = append(sessions, s.Info)
		}
	} else {
		sessions, complete = agentsessions.ScanSessions(data.WindowDays, data.Limit)
	}
	sessions = withPinned(sessions, data.Pinned)
	out := make([]wshrpc.SessionActivity, len(sessions))
	check := agentsessions.NewDirCheck(statPath)
	for i, s := range sessions {
		out[i] = sessionActivityOf(s, check)
	}
	// unlinked sessions still list, just not under their run
	if err := linkSessionsToRuns(ctx, out); err != nil {
		log.Printf("sessions activity: %v", err)
	}
	// unlinked workers still list, just not under their initiative
	if efforts, err := effortstore.GetAll(ctx); err != nil {
		log.Printf("sessions activity: reading initiatives for conductor workers: %v", err)
	} else {
		linkConductorWorkers(out, efforts)
	}
	return &wshrpc.CommandGetSessionsActivityRtnData{Sessions: withoutStrayRunAgents(out), Incomplete: !complete}, nil
}

// withoutStrayRunAgents drops the run agents no run here holds, so none lists as the user's own session.
func withoutStrayRunAgents(sessions []wshrpc.SessionActivity) []wshrpc.SessionActivity {
	out := sessions[:0]
	for _, s := range sessions {
		if !isStrayRunAgent(s) {
			out = append(out, s)
		}
	}
	return out
}

func (ws *WshServer) SearchSessionsCommand(ctx context.Context, data wshrpc.CommandSearchSessionsData) (*wshrpc.CommandSearchSessionsRtnData, error) {
	q := agentsessions.ParseQuery(data.Query)
	if len(q.Terms) == 0 {
		return &wshrpc.CommandSearchSessionsRtnData{Terms: []string{}, Results: []wshrpc.SessionSearchResult{}}, nil
	}
	maxHits := data.MaxHits
	if maxHits <= 0 {
		maxHits = defaultMaxHits
	}
	sessions, complete := agentsessions.Indexed(agentsessions.IndexWindowDays)
	link := func(s []wshrpc.SessionActivity) error { return linkSessionsToRuns(ctx, s) }
	results := searchResults(sessions, q, data.RunAgents, maxHits, link)
	return &wshrpc.CommandSearchSessionsRtnData{Terms: q.Terms, Results: results, Incomplete: !complete}, nil
}

func cutoffFromEpoch(sec int64) time.Time {
	if sec <= 0 {
		return time.Time{}
	}
	return time.Unix(sec, 0)
}

func (ws *WshServer) GetTranscriptTokensCommand(ctx context.Context, data wshrpc.CommandGetTranscriptTokensData) (*wshrpc.CommandGetTranscriptTokensRtnData, error) {
	total, err := usagestats.SumTranscript(data.Path)
	if err != nil {
		return nil, fmt.Errorf("summing transcript tokens: %w", err)
	}
	return &wshrpc.CommandGetTranscriptTokensRtnData{Tokens: total}, nil
}

func (ws *WshServer) GetTranscriptUsageCommand(ctx context.Context, data wshrpc.CommandGetTranscriptUsageData) (*wshrpc.CommandGetTranscriptUsageRtnData, error) {
	buckets, err := usagestats.TranscriptUsage(data.Path)
	if err != nil {
		return nil, fmt.Errorf("scanning transcript usage: %w", err)
	}
	out := make([]wshrpc.UsageBucket, len(buckets))
	for i, b := range buckets {
		out[i] = usageBucketToWire(b)
	}
	return &wshrpc.CommandGetTranscriptUsageRtnData{Buckets: out}, nil
}

func (ws *WshServer) GetCacheStatusCommand(ctx context.Context, data wshrpc.CommandGetCacheStatusData) (*wshrpc.CommandGetCacheStatusRtnData, error) {
	cw, err := usagestats.LastCacheWrite(data.Path)
	if err != nil {
		return nil, fmt.Errorf("checking cache status: %w", err)
	}
	if cw == nil {
		return &wshrpc.CommandGetCacheStatusRtnData{}, nil
	}
	return &wshrpc.CommandGetCacheStatusRtnData{LastWriteTs: cw.TS.Unix(), OneHour: cw.OneHour}, nil
}

func (ws *WshServer) GetBackgroundAgentsCommand(ctx context.Context, data wshrpc.CommandGetBackgroundAgentsData) (*wshrpc.CommandGetBackgroundAgentsRtnData, error) {
	agents, err := bgagents.List(ctx)
	if err != nil {
		return nil, fmt.Errorf("listing background agents: %w", err)
	}
	out := make([]wshrpc.BackgroundAgentData, len(agents))
	for i, a := range agents {
		out[i] = wshrpc.BackgroundAgentData{
			SessionId: a.SessionId, Cwd: a.Cwd, Kind: a.Kind,
			Name: a.Name, State: a.State, StartedTs: a.StartedTs,
		}
	}
	return &wshrpc.CommandGetBackgroundAgentsRtnData{Agents: out}, nil
}

func (ws *WshServer) GetWindowTokensCommand(ctx context.Context, data wshrpc.CommandGetWindowTokensData) (*wshrpc.CommandGetWindowTokensRtnData, error) {
	cutoffs := []time.Time{cutoffFromEpoch(data.FiveHourCutoff), cutoffFromEpoch(data.WeekCutoff)}
	sums, err := usagestats.WindowTokens(cutoffs)
	if err != nil {
		return nil, fmt.Errorf("summing window tokens: %w", err)
	}
	return &wshrpc.CommandGetWindowTokensRtnData{FiveHourTokens: sums[0], WeekTokens: sums[1]}, nil
}

// AgentControlCommand streams what the engine sends a block's agent session for as long as the caller
// (`wsh agentctl`, held by the session's mod) stays connected.
func (ws *WshServer) AgentControlCommand(ctx context.Context, data wshrpc.CommandAgentControlData) chan wshrpc.RespOrErrorUnion[wshrpc.AgentControlMsg] {
	ch := make(chan wshrpc.RespOrErrorUnion[wshrpc.AgentControlMsg], 1)
	oref, err := waveobj.ParseORef(data.ORef)
	if err != nil || oref.OType != waveobj.OType_Block {
		ch <- wshutil.RespErr[wshrpc.AgentControlMsg](fmt.Errorf("agent control needs a block oref, got %q", data.ORef))
		close(ch)
		return ch
	}
	msgs, done := agentctl.Register(oref.OID)
	go func() {
		defer func() {
			panichandler.PanicHandler("AgentControlCommand", recover())
		}()
		defer close(ch)
		defer done()
		for {
			select {
			case <-ctx.Done():
				return
			case msg := <-msgs:
				select {
				case ch <- wshrpc.RespOrErrorUnion[wshrpc.AgentControlMsg]{Response: wshrpc.AgentControlMsg{Text: msg.Text, Compact: msg.Compact, MidTurn: msg.MidTurn, Measure: msg.Measure, McpServer: msg.McpServer, McpEnable: msg.McpEnable}}:
				case <-ctx.Done():
					return
				}
			}
		}
	}()
	return ch
}

func (ws *WshServer) StreamAgentTranscriptCommand(ctx context.Context, data wshrpc.CommandStreamAgentTranscriptData) chan wshrpc.RespOrErrorUnion[wshrpc.AgentTranscriptUpdate] {
	ch := make(chan wshrpc.RespOrErrorUnion[wshrpc.AgentTranscriptUpdate], 16)
	go func() {
		defer func() {
			panichandler.PanicHandler("StreamAgentTranscriptCommand", recover())
		}()
		defer close(ch)
		if err := streamTranscript(ctx, data.Path, data.TailLines, ch); err != nil {
			ch <- wshutil.RespErr[wshrpc.AgentTranscriptUpdate](err)
		}
	}()
	return ch
}
