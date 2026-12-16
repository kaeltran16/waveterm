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
	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jobs"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wcore"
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
	// effortActive is the status of an initiative neither paused, done nor archived by the user
	effortActive = "active"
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
	typeLine    = orchestrate.TypeToSession
	sendCompact = compactSession
)

func init() {
	Post = post
	agentworker.ConductorNotice = takeNotice
	agentworker.InitiativeTakes = initiativeTakes
	agentworker.InitiativeNotice = initiativeNotice
	agentworker.InitiativeOwes = OwesNoticeOf
	agentworker.ConductorTabClosed = tabClosed
	agentworker.WorkFinished = workFinished
	agentworker.WorkerStarted = workerStarted
	agentworker.WorkerEnded = workerEnded
	jobs.ToConductor = jobToConductor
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
	// ctxMax is the session's context window in tokens, 0 before its status line reported one
	ctxMax int
	// compactSent is when a compaction was sent, 0 when none is outstanding; compactWorked that its turn began
	compactSent   int64
	compactWorked bool
	// compactResumed marks a compaction sent as a resume's message, whose session start is the resume's, not its end
	compactResumed bool
	// booting marks a session started again whose prompt has not opened its turn yet: typed text would be lost in it
	booting bool
	// busy is the busy mark last written to the block, nil before this process wrote one
	busy *bool
	// shareCheck is where the check of a finished compaction's share stands
	shareCheck shareCheck
	// freshDue owes a fresh session at the next delivery of lines; freshHeld marks one started since a compaction last
	// brought the share under compactAtBoundaryPct, so no other follows it
	freshDue, freshHeld bool
	// idleTold is the idle line owed in this idle stretch; kept in memory, since a restarted Arc owes it again
	idleTold bool
}

// shareCheck tracks the first share reported in the turn after a compaction ended, the one that tells whether it
// freed room: a status-line refresh right after the compaction might still measure the old context.
type shareCheck int

const (
	shareUnchecked shareCheck = iota
	shareAwaitTurn
	shareInTurn
)

// compacting marks a compaction sent. The share is unknown until the status line reports again after it, so a stale
// one cannot compact twice.
func (st *sessionState) compacting(resumed bool) {
	st.compactSent, st.compactWorked, st.compactResumed, st.ctxPct = nowMs(), false, resumed, 0
	st.shareCheck = shareUnchecked
}

// checkShare reads the first share reported after a compaction: one still at compactAtBoundaryPct owes a fresh
// session, unless one already started since a compaction last freed room.
func (st *sessionState) checkShare(effortOID string) {
	st.shareCheck = shareUnchecked
	switch {
	case st.ctxPct < compactAtBoundaryPct:
		st.freshHeld = false
	case st.freshHeld:
		log.Printf("conductor: a compaction left initiative %s's conductor at %.0f%% again since its fresh session; holding back another until a compaction frees room", effortOID, st.ctxPct)
	default:
		st.freshDue = true
	}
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

// Message takes a message for the conductor in the tab when typing it would lose it: a stopped conductor resumes its own
// session with it, and one a line has just resumed is owed it like a line, or, for the person's own, held to be typed at
// its prompt. taken is false for a session that takes typed text, which the caller delivers to. On an error nothing was
// sent.
func Message(ctx context.Context, tabId, text string, person bool) (taken bool, err error) {
	oid, blockId := conductorOfStatus(ctx, waveobj.MakeORef(waveobj.OType_Tab, tabId).String())
	if oid == "" {
		return false, fmt.Errorf("tab %s holds no conductor", tabId)
	}
	mu.Lock()
	defer mu.Unlock()
	st := stateOf(blockId)
	if sessionRunning(blockId) {
		if !st.booting && !st.compactResumed {
			return false, nil
		}
		if person {
			if err := appendLine(ctx, oid, personHeldOf, text); err != nil {
				return false, err
			}
			return true, nil
		}
		if err := owe(ctx, oid, text); err != nil {
			return false, err
		}
		return true, nil
	}
	if err := resumeWithLocked(ctx, oid, tabId, blockId, text); err != nil {
		return false, err
	}
	return true, nil
}

// resumeWithLocked restarts a stopped conductor's own session with text as its prompt, keeping the restart it is owed
// when it was cut off mid-turn.
func resumeWithLocked(ctx context.Context, oid, tabId, blockId, text string) error {
	oweRestart(ctx, oid, blockId)
	if err := agentworker.ResumeSession(ctx, tabId, text); err != nil {
		return err
	}
	noteOwnStart(ctx, oid, nil)
	st := stateOf(blockId)
	st.compactDone()
	st.booting, st.idleTold = true, false
	return nil
}

func pendingOf(a *waveobj.EffortAutonomy) *[]string    { return &a.Pending }
func personHeldOf(a *waveobj.EffortAutonomy) *[]string { return &a.PersonHeld }

// owe appends the line to the initiative's Pending, persisted so a restart loses none.
func owe(ctx context.Context, effortOID, line string) error {
	return appendLine(ctx, effortOID, pendingOf, line)
}

func appendLine(ctx context.Context, effortOID string, list func(*waveobj.EffortAutonomy) *[]string, line string) error {
	return effortstore.Update(ctx, effortOID, func(e *waveobj.Effort) error {
		if e.Autonomy == nil {
			return fmt.Errorf("initiative %s is not autonomous", effortOID)
		}
		l := list(e.Autonomy)
		*l = append(*l, line)
		return nil
	})
}

// drop removes the first n owed lines, the ones just delivered.
func drop(ctx context.Context, effortOID string, n int) {
	dropLines(ctx, effortOID, pendingOf, n)
}

// dropLines removes the first n lines of the list, the ones just delivered; lines added meanwhile were appended after
// them.
func dropLines(ctx context.Context, effortOID string, list func(*waveobj.EffortAutonomy) *[]string, n int) {
	err := effortstore.Update(ctx, effortOID, func(e *waveobj.Effort) error {
		if e.Autonomy == nil || len(*list(e.Autonomy)) < n {
			return fmt.Errorf("its lines changed under the delivery")
		}
		l := list(e.Autonomy)
		*l = (*l)[n:]
		if len(*l) == 0 {
			*l = nil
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
// resume of its own session with them when its process is stopped, nothing while it boots or works. The person's held
// lines are typed at its prompt before any of that, or resume a stopped one owed nothing else. When freshDue, a fresh
// session in its tab carries them instead.
// When compactDue, a compaction goes first, typed or as the resume's message, and the lines wait for it to finish. Lines leave Pending only once handed over. It reports whether it found nothing
// to do.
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
	// what a closing session is typed is lost with it, though its process still runs
	if s != nil && agentworker.TabClosing(s.tabId) {
		s = nil
	}
	if s == nil {
		// the person's held lines stay held: the replacement types them at its first prompt
		owed := len(a.Pending) + len(a.PersonHeld)
		if owed > 0 && replaceable(e) {
			replaceLocked(ctx, e)
			return false
		}
		if owed > 0 {
			log.Printf("conductor: initiative %s owes %d lines but its conductor %q is gone", effortOID, owed, a.Conductor)
		}
		return true
	}
	lines, held := a.Pending, a.PersonHeld
	if !sessionRunning(s.blockId) {
		switch {
		case len(lines) > 0:
			// the person's held lines wait for the prompt after this resume's boot
			resumeLocked(ctx, e, s, lines)
		case len(held) > 0:
			resumeHeldLocked(ctx, effortOID, s, held)
		default:
			return true
		}
		return false
	}
	st := stateOf(s.blockId)
	if st.booting || st.compactSent != 0 || !s.atPrompt() {
		return len(lines) == 0 && len(held) == 0 && st.compactSent == 0
	}
	// the person's lines go as typed at this prompt would have; Arc's wait for the next one
	if len(held) > 0 {
		typeLine(s.blockId, strings.Join(held, "\n"))
		dropLines(ctx, effortOID, personHeldOf, len(held))
		return false
	}
	// a compaction would free nothing, so none goes before the fresh session
	if freshDue(a, st) {
		if len(lines) == 0 {
			return true
		}
		freshLocked(ctx, e, s, st, lines)
		return false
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
	delivered(ctx, effortOID, s, lines)
	return false
}

// replaceable reports an initiative that runs on without a conductor, its tab closed: the next line owed opens a new
// one, which after a stop writes the report.
func replaceable(e *waveobj.Effort) bool {
	a := e.Autonomy
	runsOn := a.State == waveobj.EffortAuto_Auto || a.State == waveobj.EffortAuto_Stopped
	return a.Conductor == "" && a.Workspace != "" && runsOn && e.Status == effortActive
}

// hostedHere reports a conductor this Arc runs: its tab, or once that is closed the workspace its replacement opens
// in, is in this Arc's store. The vault syncs initiatives between machines but not tabs or workspaces, so another
// machine's conductor reads as not hosted here, and owing it a wake or holding it for this machine's usage would race
// that machine's own write (12-05: the merge of two such writes dropped the autonomy record).
func hostedHere(ctx context.Context, a *waveobj.EffortAutonomy) bool {
	if a.Conductor != "" {
		oref, err := waveobj.ParseORef(a.Conductor)
		if err != nil {
			return false
		}
		tab, err := wstore.DBGet[*waveobj.Tab](ctx, oref.OID)
		return err == nil && tab != nil
	}
	if a.Workspace == "" {
		return false
	}
	ws, err := wstore.DBGet[*waveobj.Workspace](ctx, a.Workspace)
	return err == nil && ws != nil
}

// Elsewhere reports a conductor another machine runs: neither its tab nor the workspace it last started or closed in
// (both record it) is in this Arc's store. Reopening or replacing it here would resume a session this
// machine lacks and take the record from the live one.
func Elsewhere(ctx context.Context, a *waveobj.EffortAutonomy) bool {
	if hostedHere(ctx, a) {
		return false
	}
	if a.Workspace == "" {
		// a record whose first conductor has not started yet is no machine's
		return a.Conductor != ""
	}
	ws, err := wstore.DBGet[*waveobj.Workspace](ctx, a.Workspace)
	return err != nil || ws == nil
}

// replaceLocked opens a new conductor carrying the lines owed, which then leave Pending. On a refusal they stay owed
// and the next tick tries again.
func replaceLocked(ctx context.Context, e *waveobj.Effort) {
	lines := e.Autonomy.Pending
	tabId, err := Start(ctx, e.OID, e.Autonomy.Workspace, e.Autonomy.Harness, strings.Join(lines, "\n"))
	noteOwnStart(ctx, e.OID, err)
	if err != nil {
		log.Printf("conductor: replacing the closed conductor of initiative %s: %v", e.OID, err)
		return
	}
	// it runs now, so it is recorded even when the caller's time is up
	ctx = context.WithoutCancel(ctx)
	err = effortstore.Update(ctx, e.OID, func(cur *waveobj.Effort) error {
		if cur.Autonomy == nil || cur.Autonomy.Conductor != "" {
			return fmt.Errorf("the initiative left the mode or got another conductor meanwhile")
		}
		cur.Autonomy.Conductor = waveobj.MakeORef(waveobj.OType_Tab, tabId).String()
		return nil
	})
	if err != nil {
		log.Printf("conductor: recording the new conductor of initiative %s, closing it: %v", e.OID, err)
		// unrecorded, every tick would open one more
		if _, err := wcore.DeleteTab(ctx, e.Autonomy.Workspace, tabId, false); err != nil {
			log.Printf("conductor: closing the unrecorded conductor %s: %v", tabId, err)
		}
		return
	}
	drop(ctx, e.OID, len(lines))
	takeOverWorkers(ctx)
}

// resumeLocked restarts a stopped conductor's own session: into a compaction when one is due, since a resume past the
// prompt cache already pays an uncached read of the whole context and every later turn then reads the small one, or
// else with its lines, which then leave Pending. When freshDue a fresh session carries them instead.
func resumeLocked(ctx context.Context, e *waveobj.Effort, s *session, lines []string) {
	effortOID, a := e.OID, e.Autonomy
	st := stateOf(s.blockId)
	if freshDue(a, st) {
		freshLocked(ctx, e, s, st, lines)
		return
	}
	compact := compactDue(a, st, lines)
	prompt := strings.Join(lines, "\n")
	if compact {
		prompt = compactCommand
	}
	err := agentworker.ResumeSession(ctx, s.tabId, prompt)
	noteOwnStart(ctx, effortOID, err)
	if err != nil {
		// still owed: the next tick retries
		log.Printf("conductor: resuming the conductor of initiative %s: %v", effortOID, err)
		return
	}
	st.booting = true
	if compact {
		st.compacting(true)
		return
	}
	// a compaction its stopped process left unfinished is not coming
	st.compactDone()
	delivered(ctx, effortOID, s, lines)
}

// resumeHeldLocked resumes a stopped conductor owed nothing else with the person's held lines, as their message to a
// stopped conductor resumes it; they then leave PersonHeld. On a refusal they stay held and the next tick retries.
func resumeHeldLocked(ctx context.Context, effortOID string, s *session, held []string) {
	if err := resumeWithLocked(ctx, effortOID, s.tabId, s.blockId, strings.Join(held, "\n")); err != nil {
		noteOwnStart(ctx, effortOID, err)
		log.Printf("conductor: resuming the conductor of initiative %s with the person's held lines: %v", effortOID, err)
		return
	}
	dropLines(ctx, effortOID, personHeldOf, len(held))
}

// freshDue reports a fresh session owed to a handed-off claude conductor whose last compaction freed too little.
func freshDue(a *waveobj.EffortAutonomy, st *sessionState) bool {
	return st.freshDue && handedOffClaude(a)
}

// freshLocked ends the conductor's session and starts a fresh one in its tab carrying the lines, which then leave
// Pending. On a refusal they stay owed and the next delivery tries again.
func freshLocked(ctx context.Context, e *waveobj.Effort, s *session, st *sessionState, lines []string) {
	err := agentworker.RestartSession(ctx, s.tabId, freshPrompt(e, lines))
	noteOwnStart(ctx, e.OID, err)
	if err != nil {
		log.Printf("conductor: starting a fresh session for the conductor of initiative %s: %v", e.OID, err)
		return
	}
	log.Printf("conductor: started a fresh session for the conductor of initiative %s: its compaction stopped freeing room", e.OID)
	st.compactDone()
	st.booting = true
	st.ctxPct, st.shareCheck, st.freshDue, st.freshHeld = 0, shareUnchecked, false, true
	delivered(ctx, e.OID, s, lines)
}

// compactDue reports a compaction owed before the lines: only a handed-off claude conductor's, at a chunk boundary
// from compactAtBoundaryPct or at any prompt from compactAnyPct.
func compactDue(a *waveobj.EffortAutonomy, st *sessionState, lines []string) bool {
	if !handedOffClaude(a) {
		return false
	}
	return st.ctxPct >= compactAnyPct || (st.ctxPct >= compactAtBoundaryPct && hasBoundary(lines))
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
	agentworker.Compact(blockId, compactInstructions)
}

// takeNotice owes a worker's notice to the conductor it is for, which a stopped one restarts for and a running one
// gets at its prompt, never while it boots. It runs under agentworker's lifeMu, so the delivery runs apart.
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
	deliverApart(oid)
	return true
}

// deliverApart delivers what the initiative owes outside the caller's locks and context.
func deliverApart(oid string) {
	go func() {
		ctx, cancel := context.WithTimeout(context.Background(), deliverTimeout)
		defer cancel()
		mu.Lock()
		defer mu.Unlock()
		deliverLocked(ctx, oid)
	}()
}
