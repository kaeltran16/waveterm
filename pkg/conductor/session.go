// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"log"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/consult"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const (
	lineRestarted = "initiative: restarted"
	// metaBusy is block meta: the conductor's latest turn had not ended. Kept on the block, not in memory, so a
	// conductor found stopped after an Arc restart is known to have been cut off mid-turn.
	metaBusy = "conductor:busy"
	// compactTimeout bounds the wait for a compaction to report its end; past it the owed lines go anyway, as a
	// lead's unconfirmed hand-off compaction is dropped
	compactTimeout = 5 * time.Minute
	// deliverTimeout bounds a delivery made outside a caller's context
	deliverTimeout = time.Minute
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
		if st.shareCheck == shareInTurn {
			st.checkShare(oid)
		}
	}
	if data.State == "" {
		return
	}
	noteCompaction(st, data)
	switch {
	case data.Ended:
		if busyMarked(ctx, blockId) {
			if err := owe(ctx, oid, lineRestarted); err != nil {
				log.Printf("conductor: owing the restart of initiative %s: %v", oid, err)
				return
			}
		}
		setBusy(ctx, st, blockId, false)
		return
	case data.State == baseds.AgentState_Working:
		setBusy(ctx, st, blockId, true)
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

// sessionTick retries refused restarts, restarts conductors owed lines after an Arc start, and stops idle ones.
func sessionTick(ctx context.Context) {
	efforts, err := effortstore.GetAll(ctx)
	if err != nil {
		log.Printf("conductor: session tick: loading initiatives: %v", err)
		return
	}
	mu.Lock()
	defer mu.Unlock()
	for _, e := range efforts {
		if a := e.Autonomy; a != nil && a.Conductor != "" && a.State != waveobj.EffortAuto_Done {
			tickSession(ctx, e.OID, a.Conductor)
		}
	}
}

func tickSession(ctx context.Context, oid, conductorORef string) {
	s := sessionOf(ctx, conductorORef)
	if s == nil {
		return
	}
	st := stateOf(s.blockId)
	if st.compactSent != 0 && nowMs()-st.compactSent >= compactTimeout.Milliseconds() {
		log.Printf("conductor: the compaction of initiative %s's conductor never reported its end; delivering anyway", oid)
		st.compactDone()
	}
	running := sessionRunning(s.blockId)
	if !running && busyMarked(ctx, s.blockId) {
		// it exited, or Arc restarted, mid-turn
		if err := owe(ctx, oid, lineRestarted); err != nil {
			log.Printf("conductor: owing the restart of initiative %s: %v", oid, err)
			return
		}
		setBusy(ctx, st, s.blockId, false)
	}
	if !deliverLocked(ctx, oid) || !running || !idleTooLong(ctx, s) {
		return
	}
	// past the prompt cache's lifetime a resume costs no more than staying alive
	if err := agentworker.StopWorker(ctx, s.tabId); err != nil {
		log.Printf("conductor: stopping the idle conductor of initiative %s: %v", oid, err)
	}
}

// idleTooLong reports a conductor at its prompt for its prompt cache's lifetime (the long one it runs on) with no worker
// of its own running and no background task a stop would kill.
func idleTooLong(ctx context.Context, s *session) bool {
	status := orchestrate.LatestAgentStatus(s.blockId, s.tabId)
	if !promptState(status.State) || time.Since(time.UnixMilli(status.Ts)) < consult.LongSessionCacheLife || !s.atPrompt() {
		return false
	}
	for _, w := range agentworker.WorkerTabs(ctx, s.tabId) {
		if sessionRunning(w.BlockIds[0]) {
			return false
		}
	}
	tab, err := wstore.DBGet[*waveobj.Tab](ctx, s.tabId)
	if err != nil || tab == nil {
		return false
	}
	block, err := wstore.DBGet[*waveobj.Block](ctx, s.blockId)
	if err != nil || block == nil {
		return false
	}
	return !agentworker.BackgroundTasksRunning(tab, block)
}

// disarmAtBoot disarms every conductor's block: no process survived the restart, and an armed block replays its last
// command line on the frontend's first resync. Its busy mark stays, so the first tick owes it the restart.
func disarmAtBoot(ctx context.Context) {
	efforts, err := effortstore.GetAll(ctx)
	if err != nil {
		log.Printf("conductor: boot: loading initiatives: %v", err)
		return
	}
	for _, e := range efforts {
		a := e.Autonomy
		if a == nil || a.Conductor == "" {
			continue
		}
		if err := jarvis.StopRunWorker(ctx, a.Conductor); err != nil {
			log.Printf("conductor: boot: disarming the conductor of initiative %s: %v", e.OID, err)
		}
	}
}
