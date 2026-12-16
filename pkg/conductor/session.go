// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"errors"
	"log"
	"slices"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/consult"
	"github.com/wavetermdev/waveterm/pkg/effortauto"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const (
	lineRestarted = "initiative: restarted"
	lineIdle      = "initiative: idle: nothing of yours is live"
	// metaBusy is block meta: the conductor's latest turn had not ended. Kept on the block, not in memory, so a
	// conductor found stopped after an Arc restart is known to have been cut off mid-turn.
	metaBusy = "conductor:busy"
	// compactTimeout bounds the wait for a compaction to report its end; past it the owed lines go anyway, as a
	// lead's unconfirmed hand-off compaction is dropped
	compactTimeout = 5 * time.Minute
	// deliverTimeout bounds a delivery made outside a caller's context
	deliverTimeout = time.Minute
	// expiryCompactLead is how long before its prompt cache expires an idle conductor is compacted: a wake past the
	// expiry re-writes its whole context at the cache-write rate, while the compaction still reads it cached. Five
	// ticks of slack, since the cache's clock starts at the last request, a little before the idle status.
	expiryCompactLead = 5 * time.Minute
)

func nowMs() int64 { return time.Now().UnixMilli() }

// noteSession reads one agent status for the conductor's session: idle flushes owed lines, the context share
// drives compaction, a mid-turn exit is owed a restart line.
func noteSession(ctx context.Context, data *baseds.AgentStatusData) {
	if data == nil || data.ORef == "" {
		return
	}
	oid, blockId := conductorOfStatus(ctx, data.ORef)
	if oid == "" {
		return
	}
	mu.Lock()
	defer mu.Unlock()
	st := stateOf(blockId)
	if data.State == baseds.AgentState_Working && st.shareCheck == shareAwaitTurn {
		st.shareCheck = shareInTurn
	}
	// a share reported while a compaction runs still measures the context it replaces
	if data.Usage != nil && st.compactSent == 0 {
		st.ctxPct = data.Usage.ContextPct
		if data.Usage.ContextMax > 0 {
			st.ctxMax = data.Usage.ContextMax
		}
		if st.shareCheck == shareInTurn {
			st.checkShare(oid)
		}
	}
	if data.State == "" {
		return
	}
	// read before noteCompaction ends it: only the session start of a compaction Arc sent is the turn's end
	arcCompacting := st.compactSent != 0
	noteCompaction(st, data)
	// its prompt opens a turn; a resume's own session start reports idle before that
	if data.State == baseds.AgentState_Working || data.Hook == baseds.AgentHook_Stop {
		st.booting = false
	}
	switch {
	case data.Ended:
		oweRestart(ctx, oid, blockId)
		return
	case data.State == baseds.AgentState_Working:
		setBusy(ctx, st, blockId, true)
		return
	case data.Hook == baseds.AgentHook_SessionStart && !arcCompacting:
		// claude's own compaction inside a turn reports its session start at the prompt; the turn goes on
		return
	case promptState(data.State):
		setBusy(ctx, st, blockId, false)
		deliverLocked(ctx, oid)
	}
}

// noteCompaction ends an outstanding compaction at its turn's end, or at the session start a compaction reports, and
// arms the check of its share. A resume reports its own session start first, so a compaction sent as a resume's
// message ends only after it worked.
func noteCompaction(st *sessionState, data *baseds.AgentStatusData) {
	if st.compactSent == 0 || data.Ts < st.compactSent {
		return
	}
	if data.State == baseds.AgentState_Working {
		st.compactWorked = true
		return
	}
	if promptState(data.State) && (st.compactWorked || (data.Hook == baseds.AgentHook_SessionStart && !st.compactResumed)) {
		st.compactDone()
		st.shareCheck = shareAwaitTurn
	}
}

// conductorOfStatus is the initiative and agent block of a status reported by a conductor, by block or by tab.
func conductorOfStatus(ctx context.Context, orefStr string) (oid, blockId string) {
	oref, err := waveobj.ParseORef(orefStr)
	if err != nil {
		return "", ""
	}
	tabId := oref.OID
	if oref.OType == waveobj.OType_Block {
		if tabId, err = wstore.DBFindTabForBlockId(ctx, oref.OID); err != nil {
			return "", ""
		}
	} else if oref.OType != waveobj.OType_Tab {
		return "", ""
	}
	tab, err := wstore.DBGet[*waveobj.Tab](ctx, tabId)
	if err != nil || tab == nil || len(tab.BlockIds) == 0 {
		return "", ""
	}
	return effortstore.BareOID(tab.Meta.GetString(waveobj.MetaKey_SessionConductor, "")), tab.BlockIds[0]
}

func busyMarked(ctx context.Context, blockId string) bool {
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	return err == nil && block != nil && block.Meta.GetBool(metaBusy, false)
}

// setBusy writes the busy mark when it changes, so a turn's many working reports write once.
func setBusy(ctx context.Context, st *sessionState, blockId string, busy bool) {
	if st.busy != nil && *st.busy == busy {
		return
	}
	oref := waveobj.MakeORef(waveobj.OType_Block, blockId)
	if _, err := wstore.UpdateObjectMeta(ctx, oref, waveobj.MetaMapType{metaBusy: busy}, false); err != nil {
		log.Printf("conductor: marking block %s busy=%v: %v", blockId, busy, err)
		return
	}
	st.busy = &busy
}

// oweRestart owes a conductor with no process the restart line when it exited, or Arc restarted, mid-turn. False when
// the line could not be recorded: the busy mark stays, so the next call owes it.
func oweRestart(ctx context.Context, oid, blockId string) bool {
	if !busyMarked(ctx, blockId) {
		return true
	}
	if err := owe(ctx, oid, lineRestarted); err != nil {
		log.Printf("conductor: owing the restart of initiative %s: %v", oid, err)
		return false
	}
	setBusy(ctx, stateOf(blockId), blockId, false)
	return true
}

// sessionTick owes the chunk wakes that fell due, the chunk job lines held for auto and the room a refused start waited
// for, retries refused restarts,
// restarts conductors owed lines after an Arc start, owes an idle conductor its sweep, and stops idle ones. A held
// job line whose initiative settled goes down the plain chain.
func sessionTick(ctx context.Context) {
	efforts, err := effortstore.GetAll(ctx)
	if err != nil {
		log.Printf("conductor: session tick: loading initiatives: %v", err)
		return
	}
	owedJobs := owedChunkJobs(ctx)
	func() {
		mu.Lock()
		defer mu.Unlock()
		for _, e := range efforts {
			if a := e.Autonomy; a != nil && (a.Conductor != "" || replaceable(e)) && a.State != waveobj.EffortAuto_Done && hostedHere(ctx, a) {
				oweDueWakes(ctx, e)
				oweJobLines(ctx, e, owedJobs)
				settleGateWait(ctx, e)
				tickSession(ctx, e)
			}
		}
	}()
	declineSettledJobs(ctx, efforts, owedJobs)
}

// oweDueWakes owes the conductor a line for each chunk whose wake fell due and clears the wake, in one write. e's
// owed lines are brought up to date, so the idle check that follows sees them.
func oweDueWakes(ctx context.Context, e *waveobj.Effort) {
	now := nowMs()
	if len(effortauto.DueWakes(e.Autonomy.Clone(), slices.Clone(e.Chunks), now)) == 0 {
		return
	}
	var pending []string
	err := effortstore.Update(ctx, e.OID, func(cur *waveobj.Effort) error {
		if cur.Autonomy == nil {
			return errUnchanged
		}
		lines := effortauto.DueWakes(cur.Autonomy, cur.Chunks, now)
		if len(lines) == 0 {
			return errUnchanged
		}
		cur.Autonomy.Pending = append(cur.Autonomy.Pending, lines...)
		pending = slices.Clone(cur.Autonomy.Pending)
		return nil
	})
	if errors.Is(err, errUnchanged) {
		return
	}
	if err != nil {
		log.Printf("conductor: owing the chunk wakes of initiative %s: %v", e.OID, err)
		return
	}
	e.Autonomy.Pending = pending
}

func tickSession(ctx context.Context, e *waveobj.Effort) {
	oid := e.OID
	s := sessionOf(ctx, e.Autonomy.Conductor)
	if s == nil {
		if replaceable(e) {
			deliverLocked(ctx, oid)
		}
		return
	}
	st := stateOf(s.blockId)
	if st.compactSent != 0 && nowMs()-st.compactSent >= compactTimeout.Milliseconds() {
		log.Printf("conductor: the compaction of initiative %s's conductor never reported its end; delivering anyway", oid)
		st.compactDone()
	}
	running := sessionRunning(s.blockId)
	if !running && !oweRestart(ctx, oid, s.blockId) {
		return
	}
	// the person's held lines are work given to it, as owed lines are; while the gate refuses its start, the sweep an
	// idle line asks for could only be refused again
	if running && e.Autonomy.State == waveobj.EffortAuto_Auto && len(e.Autonomy.Pending) == 0 && len(e.Autonomy.PersonHeld) == 0 &&
		e.Autonomy.GateWait == nil {
		// before the idle stop below: the line is delivered first, and the sweep it starts is a turn
		oweIdle(ctx, oid, s, st)
	}
	if !deliverLocked(ctx, oid) || !running {
		return
	}
	if expiryCompactDue(e.Autonomy, s, st) {
		sendCompact(s.blockId)
		st.compacting(false)
		return
	}
	if !idleTooLong(ctx, s) {
		return
	}
	// past the prompt cache's lifetime a resume costs no more than staying alive
	if err := agentworker.StopWorker(ctx, s.tabId); err != nil {
		log.Printf("conductor: stopping the idle conductor of initiative %s: %v", oid, err)
	}
}

// oweIdle owes a conductor at its prompt with no run, no worker and no job of its own live the idle line, once per idle
// stretch: something of its own seen live, or another line delivered, arms it again.
func oweIdle(ctx context.Context, oid string, s *session, st *sessionState) {
	if st.compactSent != 0 || !s.atPrompt() {
		return
	}
	if workerRunning(ctx, s.tabId) || runLive(ctx, oid) || jobRunning(ctx, oid, s.tabId) {
		st.idleTold = false
		return
	}
	if st.idleTold {
		return
	}
	if err := owe(ctx, oid, lineIdle); err != nil {
		log.Printf("conductor: owing the idle line of initiative %s: %v", oid, err)
		return
	}
	st.idleTold = true
}

// workerRunning reports a worker of the conductor's tab whose process runs.
func workerRunning(ctx context.Context, tabId string) bool {
	for _, w := range agentworker.WorkerTabs(ctx, tabId) {
		if sessionRunning(w.BlockIds[0]) {
			return true
		}
	}
	return false
}

// runLive reports a run working for the initiative: planning, in plan review or executing. A held run waits on the
// conductor and a landed or cancelled one is over, so neither keeps it busy.
func runLive(ctx context.Context, oid string) bool {
	runs, err := wstore.GetAllRunsShared(ctx)
	if err != nil {
		// read as live: a missed idle line costs less than a false one
		log.Printf("conductor: listing runs for initiative %s: %v", oid, err)
		return true
	}
	for _, r := range runs {
		if r.EffortRef != nil && effortstore.BareOID(r.EffortRef.EffortOID) == oid && jarvis.RunWorking(r.Status) {
			return true
		}
	}
	return false
}

// idleTooLong reports a running conductor at rest for its prompt cache's lifetime (the long one it runs on).
func idleTooLong(ctx context.Context, s *session) bool {
	status := orchestrate.LatestAgentStatus(s.blockId, s.tabId)
	return time.Since(time.UnixMilli(status.Ts)) >= consult.LongSessionCacheLife && atRest(ctx, s)
}

// expiryCompactDue reports a handed-off claude conductor of an auto initiative, at its prompt, whose prompt cache is
// about to expire over a context worth compacting. One already compacted reports a share under the floor, so it is
// not compacted again.
func expiryCompactDue(a *waveobj.EffortAutonomy, s *session, st *sessionState) bool {
	if !handedOffClaude(a) || a.State != waveobj.EffortAuto_Auto || st.compactSent != 0 || st.booting {
		return false
	}
	if st.ctxPct/100*float64(st.ctxMax) < agentworker.CompactMinTokens {
		return false
	}
	idleFor := time.Since(time.UnixMilli(orchestrate.LatestAgentStatus(s.blockId, s.tabId).Ts))
	cacheLife := consult.LongSessionCacheLife
	return idleFor >= cacheLife-expiryCompactLead && idleFor < cacheLife && s.atPrompt()
}

// atRest reports a conductor Arc may stop: that cuts nothing off, and no running worker still reports to its process.
func atRest(ctx context.Context, s *session) bool {
	return !workerRunning(ctx, s.tabId) && !midTurn(ctx, s)
}

// midTurn reports a conductor whose end cuts off something of its own: its turn, a question or dialog it has open, or a
// background task; for a stopped one, the turn it was cut off in. One that cannot be read counts as mid-turn.
func midTurn(ctx context.Context, s *session) bool {
	if !sessionRunning(s.blockId) {
		return busyMarked(ctx, s.blockId)
	}
	// atPrompt takes an open dialog for a prompt, but it stands inside a turn
	if !s.atPrompt() || orchestrate.LatestAgentStatus(s.blockId, s.tabId).State == baseds.AgentState_Waiting {
		return true
	}
	tab, err := wstore.DBGet[*waveobj.Tab](ctx, s.tabId)
	if err != nil || tab == nil {
		return true
	}
	block, err := wstore.DBGet[*waveobj.Block](ctx, s.blockId)
	if err != nil || block == nil {
		return true
	}
	return agentworker.BackgroundTasksRunning(tab, block)
}

// settleAtBoot disarms every conductor's block: no process survived the restart, and an armed block replays its last
// command line on the frontend's first resync. One whose initiative is not done is owed the restart when it was cut off
// mid-turn, before a line or a message can resume it, and is listed again, idle: its status events did not survive.
func settleAtBoot(ctx context.Context) {
	efforts, err := effortstore.GetAll(ctx)
	if err != nil {
		log.Printf("conductor: boot: loading initiatives: %v", err)
		return
	}
	mu.Lock()
	defer mu.Unlock()
	for _, e := range efforts {
		a := e.Autonomy
		if a == nil || a.Conductor == "" {
			continue
		}
		// one that runs was opened since the boot, by a worker settled before this
		if s := sessionOf(ctx, a.Conductor); s != nil && sessionRunning(s.blockId) {
			continue
		}
		if err := jarvis.StopRunWorker(ctx, a.Conductor); err != nil {
			log.Printf("conductor: boot: disarming the conductor of initiative %s: %v", e.OID, err)
		}
		if s := sessionOf(ctx, a.Conductor); s != nil && a.State != waveobj.EffortAuto_Done {
			oweRestart(ctx, e.OID, s.blockId)
			publishStopped(ctx, e.OID, s.blockId)
		}
	}
}

func publishStopped(ctx context.Context, oid, blockId string) {
	block, err := wstore.DBMustGet[*waveobj.Block](ctx, blockId)
	if err == nil {
		err = agentworker.PublishStopped(ctx, block)
	}
	if err != nil {
		log.Printf("conductor: boot: listing the stopped conductor of initiative %s: %v", oid, err)
	}
}
