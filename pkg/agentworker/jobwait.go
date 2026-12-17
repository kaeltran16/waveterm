// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentworker

import (
	"context"
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"

	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/consult"
	"github.com/wavetermdev/waveterm/pkg/jobs"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const (
	// shortCacheCompactLead is how long before a short prompt cache expires an agent waiting on its job is compacted:
	// the idle sweep ticks each minute, so a 2-minute window always holds a tick.
	shortCacheCompactLead = 2 * time.Minute
	// longCacheCompactLead is the conductor's lead on the long cache, which this rule reuses
	longCacheCompactLead = 5 * time.Minute
	claudeHarness        = "claude"
	// progressSweepEvery is how often the progress sweep looks for agents waiting on a background owned job: four
	// looks fall inside the minute a progress line may go in.
	progressSweepEvery = 15 * time.Second
	// progressLineLead is how long before an agent's short cache expires its progress line goes. A minute, not less:
	// the idle status lands after the last response streams, while the cache counts from the request.
	progressLineLead = time.Minute
	// progressLineSpan bounds a job's progress lines from its first: past it the lines cost about what the miss they
	// prevent does, so the agent is left to today's rules.
	progressLineSpan = 50 * time.Minute
	// jobShortIdLen is how much of a job's oid names it, as its end line does
	jobShortIdLen = 8
)

var (
	// compactSession is Compact; a seam for tests, which run no sessions
	compactSession = Compact
	// ctxTokens holds, under lifeMu, per agent block, the context its latest usage report measured.
	ctxTokens = map[string]float64{}
	// jobCompacts marks, under lifeMu, each agent block compacted while it waits on a job, so an idle stretch is
	// compacted once: false until the compaction's session start is heard, then true until its next prompt opens a turn.
	jobCompacts = map[string]bool{}
	// progressSpans holds, under lifeMu, per running owned job that got a progress line, its tab and when its first
	// line went. In memory only: a restart cuts every job off.
	progressSpans = map[string]progressSpan{}
	// progressSent holds, under lifeMu, per tab, the idle status its latest progress line went for: one line a stretch.
	progressSent = map[string]int64{}
)

type progressSpan struct {
	tabId string
	first time.Time
}

// jobRunning reports whether a job the agent in tabId started still runs, plain or owned.
func jobRunning(ctx context.Context, tabId string) bool {
	return len(jobs.RunningStartedBy(ctx, tabId)) > 0
}

// waitsOnPlainJobOnly reports whether a plain job the agent in tabId started still runs and no owned one does: an
// agent waiting on its owned job hears its progress lines instead of being compacted.
func waitsOnPlainJobOnly(ctx context.Context, tabId string) bool {
	running := jobs.RunningStartedBy(ctx, tabId)
	return len(running) > 0 && !slices.ContainsFunc(running, func(j *waveobj.Job) bool { return j.Owned })
}

func onLongCache(block *waveobj.Block) bool {
	return block.Meta.GetMap(waveobj.MetaKey_CmdEnv)[consult.PromptCacheTTLEnv] == consult.LongSessionCacheTTL
}

// noteJobWaitLocked reads an agent's status for its compaction: its context from a usage report, and the end of an
// idle stretch it was compacted in.
func noteJobWaitLocked(blockId string, data *baseds.AgentStatusData) {
	done, compacted := jobCompacts[blockId]
	switch {
	case compacted && !done && data.Hook == baseds.AgentHook_SessionStart:
		jobCompacts[blockId] = true
	case compacted && done && data.State == baseds.AgentState_Working && data.Hook == baseds.AgentHook_UserPromptSubmit:
		delete(jobCompacts, blockId)
	}
	// a share reported while a compaction runs still measures the context it replaces
	if data.Usage != nil && data.Usage.ContextMax > 0 && (!compacted || done) {
		ctxTokens[blockId] = data.Usage.ContextPct / 100 * float64(data.Usage.ContextMax)
	}
}

// compactWaitingLocked compacts a claude agent idle at its prompt while only plain jobs it started run, inside the
// window before its prompt cache expires, when its context is worth compacting: a resume past the cache then
// re-writes only the summary. A conductor keeps its own rule. An agent the user killed has no process to compact, and
// its mark clears once it runs again.
func compactWaitingLocked(ctx context.Context, tab *waveobj.Tab) {
	blockId := tab.BlockIds[0]
	if _, compacted := jobCompacts[blockId]; compacted || ctxTokens[blockId] < CompactMinTokens {
		return
	}
	if tab.Meta.HasKey(waveobj.MetaKey_SessionConductor) || !shellRunning(blockId) || promptOpen(tab.OID, blockId) {
		return
	}
	st := orchestrate.LatestAgentStatus(blockId, tab.OID)
	if st.State != baseds.AgentState_Idle || st.Ended || tab.Meta.GetString(metaTabHarness, st.Agent) != claudeHarness {
		return
	}
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	if err != nil || block == nil {
		return
	}
	cacheLife, lead := orchestrate.WorkerCacheTTL, shortCacheCompactLead
	if onLongCache(block) {
		cacheLife, lead = consult.LongSessionCacheLife, longCacheCompactLead
	}
	idleFor := now().Sub(time.UnixMilli(st.Ts))
	if idleFor < cacheLife-lead || idleFor >= cacheLife || !waitsOnPlainJobOnly(ctx, tab.OID) {
		return
	}
	jobCompacts[blockId] = false
	delete(ctxTokens, blockId)
	compactSession(blockId, "")
}

// sweepProgress sends each live agent idle on the short cache while its background owned job runs one line with the
// job's progress just before its cache expires: the line's read keeps the cache warm for the job's end line. A job
// gets lines for progressLineSpan from its first; past the cache's life none goes, the miss having happened.
func sweepProgress(ctx context.Context) {
	lifeMu.Lock()
	defer lifeMu.Unlock()
	dropEndedSpansLocked(ctx)
	tabs, err := wstore.DBGetAllObjsByType[*waveobj.Tab](ctx, waveobj.OType_Tab)
	if err != nil {
		logErr("progress sweep: loading tabs: %v", err)
		return
	}
	for _, tab := range tabs {
		if len(tab.BlockIds) > 0 {
			sendProgressLocked(ctx, tab)
		}
	}
}

// dropEndedSpansLocked forgets the spans of jobs no longer running, and the stretch marks of tabs left with none.
func dropEndedSpansLocked(ctx context.Context) {
	running, spanTabs := map[string]bool{}, map[string]bool{}
	for _, span := range progressSpans {
		if spanTabs[span.tabId] {
			continue
		}
		spanTabs[span.tabId] = true
		for _, job := range jobs.OwnedBy(ctx, span.tabId) {
			running[job.OID] = true
		}
	}
	maps.DeleteFunc(progressSpans, func(oid string, _ progressSpan) bool { return !running[oid] })
	clear(spanTabs)
	for _, span := range progressSpans {
		spanTabs[span.tabId] = true
	}
	maps.DeleteFunc(progressSent, func(tabId string, _ int64) bool { return !spanTabs[tabId] })
}

func sendProgressLocked(ctx context.Context, tab *waveobj.Tab) {
	blockId := tab.BlockIds[0]
	st := orchestrate.LatestAgentStatus(blockId, tab.OID)
	idleFor := now().Sub(time.UnixMilli(st.Ts))
	if st.State != baseds.AgentState_Idle || progressSent[tab.OID] == st.Ts ||
		idleFor < orchestrate.WorkerCacheTTL-progressLineLead || idleFor >= orchestrate.WorkerCacheTTL {
		return
	}
	if !agentLive(tab.OID, blockId) || promptOpen(tab.OID, blockId) {
		return
	}
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	if err != nil || block == nil || onLongCache(block) {
		return
	}
	due := progressDueLocked(ctx, tab.OID)
	if len(due) == 0 {
		return
	}
	for _, job := range due {
		if _, started := progressSpans[job.OID]; !started {
			progressSpans[job.OID] = progressSpan{tabId: tab.OID, first: now()}
		}
	}
	progressSent[tab.OID] = st.Ts
	deliverNotice(blockId, progressLine(due))
}

// progressDueLocked is the background owned jobs of the agent in tabId still inside their progress lines' span.
func progressDueLocked(ctx context.Context, tabId string) []*waveobj.Job {
	return slices.DeleteFunc(jobs.OwnedBy(ctx, tabId), func(j *waveobj.Job) bool {
		span, started := progressSpans[j.OID]
		return j.Attached || (started && now().Sub(span.first) >= progressLineSpan)
	})
}

// lineDueLocked reports whether a progress line is still due to the agent: on the short cache, with a background owned
// job inside its span.
func lineDueLocked(ctx context.Context, tabId string, block *waveobj.Block) bool {
	return !onLongCache(block) && len(progressDueLocked(ctx, tabId)) > 0
}

func progressLine(due []*waveobj.Job) string {
	parts := make([]string, len(due))
	for i, job := range due {
		elapsed := max(now().Sub(time.UnixMilli(job.StartedTs)), 0).Round(time.Second)
		part := fmt.Sprintf("job %s still running after %s", job.OID[:min(jobShortIdLen, len(job.OID))], elapsed)
		if job.Total > 0 {
			part += fmt.Sprintf(" (%d/%d)", job.Done, job.Total)
		}
		if job.LastLine != "" {
			part += ": " + job.LastLine
		}
		parts[i] = part
	}
	return strings.Join(parts, "; ") + ". Nothing to do until its end line comes; end your turn."
}
