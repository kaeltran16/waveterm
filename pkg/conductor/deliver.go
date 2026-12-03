// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"fmt"
	"log"
	"regexp"
	"slices"
	"strings"
	"sync"

	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/agentctl"
	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const (
	// a chunk boundary (a run landed or held) compacts from this context share, any prompt from compactAnyPct
	compactAtBoundaryPct = 60
	compactAnyPct        = 85
	// compactInstructions is what a conductor's compaction keeps: it must stay bound to its initiative and its calls.
	compactInstructions = "Keep: the kickoff's done line, non-goals and failure criteria, the chunk plan and each chunk's state, the runs and workers in flight, and the calls you made and why. Drop: tool output, code bodies, reports you already acted on."
	compactCommand      = "/compact " + compactInstructions
)

// boundaryLine is a line owed at a chunk boundary, the moment decision 7 compacts at.
var boundaryLine = regexp.MustCompile(`^initiative: run \S+ (landed|held)`)

// seams for tests, which run no processes
var (
	sessionRunning = func(blockId string) bool {
		rs := blockcontroller.GetBlockControllerRuntimeStatus(blockId)
		return rs != nil && rs.ShellProcStatus == blockcontroller.Status_Running
	}
	sendLine    = orchestrate.SendToSession
	sendCompact = compactSession
)

func init() {
	Post = post
	agentworker.StoppedParentNotice = takeNotice
	agentworker.ConductorTabClosed = pauseClosed
	agentworker.WorkFinished = workFinished
}

var (
	// mu serializes every delivery and the session state below, so an owed line is typed once. Never taken under
	// agentworker's lifeMu: a delivery resumes and stops sessions, which take it.
	mu sync.Mutex
	// sessions holds, per conductor block, what its statuses told: its context share and an outstanding compaction.
	sessions = map[string]*sessionState{}
)

type sessionState struct {
	ctxPct float64
	// compactSent is when a compaction was sent, 0 when none is outstanding; compactWorked that its turn began
	compactSent   int64
	compactWorked bool
	// busy is the busy mark last written to the block, nil before this process wrote one
	busy *bool
	// idleTold is the idle line owed in this idle stretch; kept in memory, since a restarted Arc owes it again
	idleTold bool
}

func stateOf(blockId string) *sessionState {
	st := sessions[blockId]
	if st == nil {
		st = &sessionState{}
		sessions[blockId] = st
	}
	return st
}

// post owes the line and delivers what is owed.
func post(ctx context.Context, effortOID, line string) {
	if err := owe(ctx, effortOID, line); err != nil {
		log.Printf("conductor: owing %q to initiative %s: %v", line, effortOID, err)
		return
	}
	mu.Lock()
	defer mu.Unlock()
	deliverLocked(ctx, effortOID)
}

// owe appends the line to the initiative's Pending, persisted so a restart loses none.
func owe(ctx context.Context, effortOID, line string) error {
	return effortstore.Update(ctx, effortOID, func(e *waveobj.Effort) error {
		if e.Autonomy == nil {
			return fmt.Errorf("initiative %s is not autonomous", effortOID)
		}
		e.Autonomy.Pending = append(e.Autonomy.Pending, line)
		return nil
	})
}

// drop removes the first n owed lines, the ones just delivered; lines owed meanwhile were appended after them.
func drop(ctx context.Context, effortOID string, n int) {
	err := effortstore.Update(ctx, effortOID, func(e *waveobj.Effort) error {
		if e.Autonomy == nil || len(e.Autonomy.Pending) < n {
			return fmt.Errorf("its owed lines changed under the delivery")
		}
		e.Autonomy.Pending = e.Autonomy.Pending[n:]
		if len(e.Autonomy.Pending) == 0 {
			e.Autonomy.Pending = nil
		}
		return nil
	})
	if err != nil {
		log.Printf("conductor: clearing %d delivered lines of initiative %s: %v", n, effortOID, err)
	}
}

// session is a conductor's tab and agent block.
type session struct {
	tabId, blockId string
}

// sessionOf loads the session Autonomy.Conductor names; nil when its tab is gone or has no block.
func sessionOf(ctx context.Context, conductorORef string) *session {
	oref, err := waveobj.ParseORef(conductorORef)
	if err != nil || oref.OType != waveobj.OType_Tab {
		return nil
	}
	tab, err := wstore.DBGet[*waveobj.Tab](ctx, oref.OID)
	if err != nil {
		log.Printf("conductor: loading tab %s: %v", oref.OID, err)
		return nil
	}
	if tab == nil || len(tab.BlockIds) == 0 {
		return nil
	}
	return &session{tabId: tab.OID, blockId: tab.BlockIds[0]}
}

// atPrompt reports a session that takes typed input: idle or waiting at its prompt, not ended back to its shell, and
// not on a question of its own, which a typed line would answer.
func (s *session) atPrompt() bool {
	st := orchestrate.LatestAgentStatus(s.blockId, s.tabId)
	if st.Ended || !promptState(st.State) {
		return false
	}
	_, asking := agentask.GlobalRegistry.Get(waveobj.MakeORef(waveobj.OType_Block, s.blockId).String())
	return !asking
}

func promptState(state string) bool {
	return state == baseds.AgentState_Idle || state == baseds.AgentState_Waiting
}

// deliverLocked hands the conductor what it is owed: the lines joined into one message when it is at its prompt, a
// resume of its own session with them when its process is stopped, nothing while it works. A compaction goes first at
// a chunk boundary past compactAtBoundaryPct, or at any prompt past compactAnyPct, and the lines wait for it to
// finish. Lines leave Pending only once handed over. It reports whether it found nothing to do.
func deliverLocked(ctx context.Context, effortOID string) (quiet bool) {
	e, err := effortstore.Get(ctx, effortOID)
	if err != nil {
		log.Printf("conductor: loading initiative %s: %v", effortOID, err)
		return false
	}
	a := e.Autonomy
	if a == nil {
		return true
	}
	s := sessionOf(ctx, a.Conductor)
	if s == nil {
		if len(a.Pending) > 0 {
			log.Printf("conductor: initiative %s owes %d lines but its conductor %q is gone", effortOID, len(a.Pending), a.Conductor)
		}
		return true
	}
	lines := a.Pending
	if !sessionRunning(s.blockId) {
		if len(lines) == 0 {
			return true
		}
		if err := agentworker.ResumeSession(ctx, s.tabId, strings.Join(lines, "\n")); err != nil {
			// still owed: the next tick retries
			log.Printf("conductor: resuming the conductor of initiative %s: %v", effortOID, err)
			return false
		}
		delivered(ctx, effortOID, s, lines)
		return false
	}
	st := stateOf(s.blockId)
	if st.compactSent != 0 || !s.atPrompt() {
		return len(lines) == 0 && st.compactSent == 0
	}
	if st.ctxPct >= compactAnyPct || (st.ctxPct >= compactAtBoundaryPct && hasBoundary(lines)) {
		sendCompact(s.blockId)
		// unknown until the status line reports again, so a stale share cannot compact twice
		st.compactSent, st.compactWorked, st.ctxPct = nowMs(), false, 0
		return false
	}
	if len(lines) == 0 {
		return true
	}
	sendLine(s.blockId, strings.Join(lines, "\n"))
	delivered(ctx, effortOID, s, lines)
	return false
}

// delivered clears the lines just handed over; any but the idle line starts a new idle stretch.
func delivered(ctx context.Context, effortOID string, s *session, lines []string) {
	drop(ctx, effortOID, len(lines))
	if slices.ContainsFunc(lines, func(l string) bool { return l != lineIdle }) {
		stateOf(s.blockId).idleTold = false
	}
}

func hasBoundary(lines []string) bool {
	for _, l := range lines {
		if boundaryLine.MatchString(l) {
			return true
		}
	}
	return false
}

// compactSession asks the session to compact the way a lead's hand-off does: over its mod's stream when it holds one,
// typed as /compact otherwise.
func compactSession(blockId string) {
	if agentctl.Send(blockId, agentctl.Msg{Text: compactCommand, Compact: compactInstructions}) {
		return
	}
	orchestrate.TypeToSession(blockId, compactCommand)
}

// takeNotice owes a worker's notice to the stopped conductor it is for, so the conductor restarts for it. It runs
// under agentworker's lifeMu, so the delivery runs apart.
func takeNotice(ctx context.Context, parentTabId, notice string) bool {
	tab, err := wstore.DBGet[*waveobj.Tab](ctx, parentTabId)
	if err != nil || tab == nil {
		return false
	}
	oid := effortstore.BareOID(tab.Meta.GetString(waveobj.MetaKey_SessionConductor, ""))
	if oid == "" {
		return false
	}
	if err := owe(ctx, oid, notice); err != nil {
		log.Printf("conductor: owing a worker notice to initiative %s: %v", oid, err)
		return false
	}
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), deliverTimeout)
		defer cancel()
		mu.Lock()
		defer mu.Unlock()
		deliverLocked(ctx, oid)
	}()
	return true
}
