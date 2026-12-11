// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentworker

import (
	"context"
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
)

var (
	// compactSession is Compact; a seam for tests, which run no sessions
	compactSession = Compact
	// ctxTokens holds, under lifeMu, per agent block, the context its latest usage report measured.
	ctxTokens = map[string]float64{}
	// jobCompacts marks, under lifeMu, each agent block compacted while it waits on a job, so an idle stretch is
	// compacted once: false until the compaction's session start is heard, then true until its next prompt opens a turn.
	jobCompacts = map[string]bool{}
)

// jobRunning reports whether a plain job the agent in tabId started still runs.
func jobRunning(ctx context.Context, tabId string) bool {
	return len(jobs.RunningStartedBy(ctx, tabId)) > 0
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

// compactWaitingLocked compacts a claude agent idle at its prompt while a plain job it started runs, inside the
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
	if block.Meta.GetMap(waveobj.MetaKey_CmdEnv)[consult.PromptCacheTTLEnv] == consult.LongSessionCacheTTL {
		cacheLife, lead = consult.LongSessionCacheLife, longCacheCompactLead
	}
	idleFor := now().Sub(time.UnixMilli(st.Ts))
	if idleFor < cacheLife-lead || idleFor >= cacheLife || !jobRunning(ctx, tab.OID) {
		return
	}
	jobCompacts[blockId] = false
	delete(ctxTokens, blockId)
	compactSession(blockId, "")
}
