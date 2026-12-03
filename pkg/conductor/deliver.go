// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"fmt"
	"log"
	"regexp"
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
	// a handed-off claude conductor compacts at a chunk boundary (a run landed or held) from this context share, at
	// any prompt from compactAnyPct
	compactAtBoundaryPct = 30
	compactAnyPct        = 40
	// compactInstructions keeps only what Arc does not store, so the summary stays the same size however many chunks
	// ran: the chunk plan, chunk states and calls are on the initiative, and the re-grounding has it re-read them.
	compactInstructions = "Keep only: the initiative you conduct, the kickoff file's path, the runs and workers in flight (their ids and chunks), and the turn in progress. Drop: the chunk plan, the chunk states and the calls you made (the initiative stores them; you re-read it), tool output, code bodies, and reports you already acted on."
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
	// compactResumed marks a compaction sent as a resume's message, whose session start is the resume's, not its end
	compactResumed bool
	// busy is the busy mark last written to the block, nil before this process wrote one
	busy *bool
}

// compacting marks a compaction sent. The share is unknown until the status line reports again after it, so a stale
// one cannot compact twice.
func (st *sessionState) compacting(resumed bool) {
	st.compactSent, st.compactWorked, st.compactResumed, st.ctxPct = nowMs(), false, resumed, 0
}

// compactDone clears an outstanding compaction.
func (st *sessionState) compactDone() {
	st.compactSent, st.compactWorked, st.compactResumed = 0, false, false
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
// resume of its own session with them when its process is stopped, nothing while it works. When compactDue, a
// compaction goes first, typed or as the resume's message, and the lines wait for it to finish. Lines leave Pending
// only once handed over. It reports whether it found nothing to do.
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
		resumeLocked(ctx, effortOID, s, a, lines)
		return false
	}
	st := stateOf(s.blockId)
	if st.compactSent != 0 || !s.atPrompt() {
		return len(lines) == 0 && st.compactSent == 0
	}
	if compactDue(a, st, lines) {
		sendCompact(s.blockId)
		st.compacting(false)
		return false
	}
	if len(lines) == 0 {
		return true
	}
	sendLine(s.blockId, strings.Join(lines, "\n"))
	drop(ctx, effortOID, len(lines))
	return false
}

// resumeLocked restarts a stopped conductor's own session: into a compaction when one is due, since a resume past the
// prompt cache already pays an uncached read of the whole context and every later turn then reads the small one, or
// else with its lines, which then leave Pending.
func resumeLocked(ctx context.Context, effortOID string, s *session, a *waveobj.EffortAutonomy, lines []string) {
	st := stateOf(s.blockId)
	compact := compactDue(a, st, lines)
	prompt := strings.Join(lines, "\n")
	if compact {
		prompt = compactCommand
	}
	if err := agentworker.ResumeSession(ctx, s.tabId, prompt); err != nil {
		// still owed: the next tick retries
		log.Printf("conductor: resuming the conductor of initiative %s: %v", effortOID, err)
		return
	}
	if compact {
		st.compacting(true)
		return
	}
	// a compaction its stopped process left unfinished is not coming
	st.compactDone()
	drop(ctx, effortOID, len(lines))
}

// compactDue reports a compaction owed before the lines: only a handed-off claude conductor's, at a chunk boundary
// from compactAtBoundaryPct or at any prompt from compactAnyPct.
func compactDue(a *waveobj.EffortAutonomy, st *sessionState, lines []string) bool {
	if !handedOffClaude(a) {
		return false
	}
	return st.ctxPct >= compactAnyPct || (st.ctxPct >= compactAtBoundaryPct && hasBoundary(lines))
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
