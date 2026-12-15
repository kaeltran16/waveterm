// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Package conductor runs the agent session that drives an autonomous initiative: its start, the lines owed to
// it, its restart and idle stop, and the run and usage events it is woken for. The initiative's state lives on
// waveobj.Effort.Autonomy; this package only keeps the session alive and fed.
package conductor

import (
	"context"
	"errors"
	"fmt"
	"log"
	"strings"
	"sync"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/effortauto"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wconfig"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const (
	tickEvery = time.Minute
	// maxWorkerDepth bounds the parent walk of EffortOf, so a corrupt parent cycle ends instead of spinning
	maxWorkerDepth = 8
)

const (
	// conductorSkill is the skill holding the conductor's rules for the mode
	conductorSkill = "arc:conductor"
	defaultHarness = "claude"
)

// projectDir is the folder a project is registered at, "" when it is not. A var so tests need no config watcher.
var projectDir = func(name string) string {
	return wconfig.GetWatcher().GetFullConfig().Projects[name].Path
}

// Start opens the conductor's tab for the initiative in its project's folder and returns its id. The tab is tagged
// with the initiative (session:conductor, session:effort); the launch prompt names it and the skill to load, and
// prompt, when given, is added to it. runtime "" is claude.
func Start(ctx context.Context, effortOID, workspaceId, runtime, prompt string) (string, error) {
	e, cwd, err := loadForStart(ctx, effortOID)
	if err != nil {
		return "", err
	}
	return agentworker.StartSession(ctx, sessionStart(e, cwd, workspaceId, runtime, launchPrompt(e, prompt), ""))
}

// Reopen opens a conductor tab for the initiative that resumes the session of the conductor whose tab closed last
// (Autonomy.Session), at its prompt, and returns the tab's id.
func Reopen(ctx context.Context, effortOID, workspaceId string) (string, error) {
	e, cwd, err := loadForStart(ctx, effortOID)
	if err != nil {
		return "", err
	}
	if e.Autonomy.Session == "" {
		return "", fmt.Errorf("the session of initiative %s's conductor was not recorded when its tab closed", e.OID)
	}
	return agentworker.StartSession(ctx, sessionStart(e, cwd, workspaceId, e.Autonomy.Harness, "", e.Autonomy.Session))
}

// loadForStart is an autonomous initiative and the folder its conductor runs in.
func loadForStart(ctx context.Context, effortOID string) (*waveobj.Effort, string, error) {
	e, err := effortstore.Get(ctx, effortOID)
	if err != nil {
		return nil, "", err
	}
	if e.Autonomy == nil {
		return nil, "", fmt.Errorf("initiative %s is not autonomous", e.OID)
	}
	if e.Project == "" {
		return nil, "", fmt.Errorf("initiative %s names no project to start its conductor in", e.OID)
	}
	cwd := projectDir(e.Project)
	if cwd == "" {
		return nil, "", fmt.Errorf("project %q has no registered folder to start the conductor in", e.Project)
	}
	return e, cwd, nil
}

// sessionStart is a conductor's session, tagged with its initiative (session:conductor, session:effort).
func sessionStart(e *waveobj.Effort, cwd, workspaceId, runtime, prompt, resume string) agentworker.SessionStart {
	if runtime == "" {
		runtime = defaultHarness
	}
	ref := waveobj.MakeORef(waveobj.OType_Effort, e.OID).String()
	return agentworker.SessionStart{
		WorkspaceId: workspaceId, Cwd: cwd, Harness: runtime, Name: "Conductor: " + e.Title, Prompt: prompt, Resume: resume,
		TabMeta: waveobj.MetaMapType{
			waveobj.MetaKey_SessionConductor: ref,
			waveobj.MetaKey_SessionEffort:    ref,
			waveobj.MetaKey_SessionProject:   e.Project,
		},
	}
}

// launchPrompt names the initiative, says whether the kickoff is fresh or for what is left (the chunks not done),
// and points the conductor at its skill.
func launchPrompt(e *waveobj.Effort, extra string) string {
	var b strings.Builder
	fmt.Fprintln(&b, identityLine(e))
	if goal := strings.TrimSpace(e.Autonomy.Goal); goal != "" {
		fmt.Fprintf(&b, "What it should achieve: %s\n", goal)
	}
	var open []string
	for _, c := range e.Chunks {
		if c.Status != "done" && c.Status != "skipped" {
			open = append(open, c.Label)
		}
	}
	switch {
	case e.Autonomy.Kickoff != "":
		// a conductor started after its predecessor's tab was closed: the kickoff is done and must not run again
		fmt.Fprintf(&b, "Its kickoff is done (%s); the conductor before you had its tab closed. Treat this start as `%srestarted`.\n", e.Autonomy.Kickoff, effortauto.LinePrefix)
	case len(open) > 0:
		fmt.Fprintf(&b, "It already has a plan: run the kickoff for what is left, the chunks not done: %s.\n", strings.Join(open, ", "))
	case len(e.Chunks) > 0:
		b.WriteString("Every chunk of its plan is done: run the kickoff for what is left, if anything.\n")
	default:
		b.WriteString("Nothing is planned yet: run a fresh kickoff.\n")
	}
	fmt.Fprintf(&b, "Load the %s skill now and follow it.", conductorSkill)
	if extra = strings.TrimSpace(extra); extra != "" {
		b.WriteString("\n\n" + extra)
	}
	return b.String()
}

// freshPrompt opens the fresh session Arc starts in a conductor's own tab once its compaction stopped freeing room: the
// kickoff is done, the start counts as a restart, and the lines owed follow.
func freshPrompt(e *waveobj.Effort, lines []string) string {
	return fmt.Sprintf("%s\nIts kickoff is done (%s); Arc ended your previous session in this tab to free context. Treat this start as `%s`.\nLoad the %s skill now and follow it.\n\n%s",
		identityLine(e), e.Autonomy.Kickoff, lineRestarted, conductorSkill, strings.Join(lines, "\n"))
}

// Gone reports a conductor whose tab was closed: the lines owed to it wait until a new conductor is started.
func Gone(ctx context.Context, conductorORef string) bool {
	return sessionOf(ctx, conductorORef) == nil
}

// errNotPausable leaves an initiative its conductor's close cannot pause as it is
var errNotPausable = errors.New("not pausable")

// tabClosed settles the initiative whose conductor's tab is closing. A conductor at rest leaves it running: the next
// line owed opens a new one (replaceLocked). One closed at work pauses it, so it reads as stopped and Resume starts a
// new conductor. One waiting on the user (a check-in, a stop, a review) stays: their answer starts the new one.
// A closing worker of a conductor leaves its chunk first (detachWorker).
func tabClosed(ctx context.Context, tabId string) {
	tab, err := wstore.DBGet[*waveobj.Tab](ctx, tabId)
	if err != nil || tab == nil {
		return
	}
	// before the detach, so the end still names the chunk it worked
	workerEnded(ctx, tab, jarvis.WorkerEnd_Closed, "")
	if oid := workerEffort(ctx, tab); oid != "" {
		detachWorker(ctx, oid, tabId)
	}
	oid := effortstore.BareOID(tab.Meta.GetString(waveobj.MetaKey_SessionConductor, ""))
	if oid == "" {
		return
	}
	ref := waveobj.MakeORef(waveobj.OType_Tab, tabId).String()
	workspaceId, err := wstore.DBFindWorkspaceForTabId(ctx, tabId)
	if err != nil {
		log.Printf("conductor: finding the workspace of initiative %s's closing conductor: %v", oid, err)
	}
	sessionId, rest := "", false
	// mu is not held: a delivery that starts a conductor and is refused closes its tab, which comes here
	if s := sessionOf(ctx, ref); s != nil {
		if block, err := wstore.DBGet[*waveobj.Block](ctx, s.blockId); err == nil && block != nil {
			sessionId = block.Meta.GetString(agentworker.MetaSessionId, "")
		}
		rest = atRest(ctx, s)
	}
	err = effortstore.Update(ctx, oid, func(e *waveobj.Effort) error {
		// a stale tab of a conductor already replaced is not the initiative's
		if e.Autonomy == nil || e.Autonomy.Conductor != ref {
			return errNotPausable
		}
		recorded := false
		if sessionId != "" && e.Autonomy.Session != sessionId {
			e.Autonomy.Session, recorded = sessionId, true
		}
		// on every close: it tells a conductor closed here from another machine's, whose tab this store never had (Elsewhere)
		if workspaceId != "" && e.Autonomy.Workspace != workspaceId {
			e.Autonomy.Workspace, recorded = workspaceId, true
		}
		if rest && workspaceId != "" && (e.Autonomy.State == waveobj.EffortAuto_Auto || e.Autonomy.State == waveobj.EffortAuto_Usage) {
			e.Autonomy.Conductor = ""
			return nil
		}
		// a state the close cannot pause (one waiting on the user, or done) keeps its state
		if _, err := effortauto.ApplyTo(e, effortauto.Action_Pause, effortauto.Facts{Now: nowMs()}); err != nil && !recorded {
			return errNotPausable
		}
		return nil
	})
	if err != nil && !errors.Is(err, errNotPausable) {
		log.Printf("conductor: settling initiative %s after its conductor's tab closed: %v", oid, err)
	}
}

// workFinished reports a conductor's worker whose work is settled: its initiative is finished, or the chunk it is
// attached to is done, skipped or deferred. A worker on no chunk keeps the stopped sweep's timeout.
func workFinished(ctx context.Context, tab *waveobj.Tab) bool {
	oid := workerEffort(ctx, tab)
	if oid == "" {
		return false
	}
	e, err := effortstore.Get(ctx, oid)
	if err != nil || e.Autonomy == nil {
		return false
	}
	if e.Autonomy.State == waveobj.EffortAuto_Review || e.Autonomy.State == waveobj.EffortAuto_Done {
		return true
	}
	for _, c := range e.Chunks {
		for _, w := range c.WorkRefs {
			if workerRef(w, tab.OID) {
				return c.Status == "done" || c.Status == "skipped" || c.Status == "deferred"
			}
		}
	}
	return false
}

// workerEffort names the initiative of a conductor's worker: the one it is stamped with, which outlives its
// conductor's tab, else (a worker started before the stamp) its parent's, when the parent is a conductor.
func workerEffort(ctx context.Context, tab *waveobj.Tab) string {
	if oid := effortstore.BareOID(tab.Meta.GetString(agentworker.MetaWorkerInitiative, "")); oid != "" {
		return oid
	}
	parent, err := wstore.DBGet[*waveobj.Tab](ctx, agentworker.ParentOf(tab))
	if err != nil || parent == nil {
		return ""
	}
	return effortstore.BareOID(parent.Meta.GetString(waveobj.MetaKey_SessionConductor, ""))
}

// workerRef reports a chunk workref that attaches the worker in tab tabId.
func workerRef(w waveobj.ChunkWorkRef, tabId string) bool {
	return w.Kind == "agent" && sameTab(strings.TrimPrefix(w.ORef, "agent:"), tabId)
}

var errNotAttached = errors.New("not attached")

// detachWorker drops a closing worker's workrefs, whatever its chunk's status: a closed tab works no chunk, so a ref
// left behind is an orphan the cockpit still reads as a worker on it. The chunk keeps its status and gains the
// detach note, as for a sealed run (jarvisstate.DetachRunFromChunk).
func detachWorker(ctx context.Context, oid, tabId string) {
	err := effortstore.Update(ctx, oid, func(e *waveobj.Effort) error {
		var ops []wshrpc.EffortOp
		for _, c := range e.Chunks {
			for _, w := range c.WorkRefs {
				if workerRef(w, tabId) {
					ops = append(ops, wshrpc.EffortOp{Op: "detachWork", Chunk: c.Label, Kind: w.Kind, ORef: w.ORef})
				}
			}
		}
		if len(ops) == 0 {
			return errNotAttached
		}
		return jarvis.ApplyEffortOps(e, ops, "", nowMs())
	})
	if err != nil && !errors.Is(err, errNotAttached) {
		log.Printf("conductor: detaching closed worker %s from initiative %s: %v", tabId, oid, err)
	}
}

// workerStarted records a conductor's worker's start on its initiative.
func workerStarted(ctx context.Context, initiative, tabId, sessionId, name string) {
	oid := effortstore.BareOID(initiative)
	err := effortstore.Update(ctx, oid, func(e *waveobj.Effort) error {
		// the session lets History list the worker under this initiative once its tab is gone
		e.Events = append(e.Events, waveobj.EffortEvent{Ts: nowMs(), Kind: jarvis.EffortEvent_WorkerStarted, Text: tabId + " " + name, Session: sessionId})
		return nil
	})
	if err != nil {
		log.Printf("conductor: recording worker %s's start on initiative %s: %v", tabId, oid, err)
	}
}

var errEndRecorded = errors.New("end recorded")

// workerEnded records the end of a conductor's worker (one stamped agentworker.MetaWorkerInitiative) on its
// initiative, once: a worker that settled and later closes ended at its settle. It names the chunk the worker is
// attached to. A worker started before Arc recorded workers has no stamp, and no end.
func workerEnded(ctx context.Context, tab *waveobj.Tab, outcome, answer string) {
	oid := effortstore.BareOID(tab.Meta.GetString(agentworker.MetaWorkerInitiative, ""))
	if oid == "" {
		return
	}
	err := effortstore.Update(ctx, oid, func(e *waveobj.Effort) error {
		if jarvis.WorkerEndRecorded(e, tab.OID) {
			return errEndRecorded
		}
		jarvis.RecordInitiativeEvent(e, jarvis.EffortEvent_WorkerEnded, attachedChunk(e, tab.OID), jarvis.WorkerEndedText(tab.OID, outcome, answer), nowMs())
		return nil
	})
	if err != nil && !errors.Is(err, errEndRecorded) && !errors.Is(err, wstore.ErrNotFound) {
		log.Printf("conductor: recording worker %s's end on initiative %s: %v", tab.OID, oid, err)
	}
}

// WorkerAnswered records a conductor's line to its worker (tab tabId) on the initiative the worker is stamped with, so
// the worker's next turn end is recorded again (jarvis.WorkerEndRecorded). A tab with no stamp records nothing. A
// failure is logged: the line is already sent.
func WorkerAnswered(ctx context.Context, tabId, text string) {
	tab, err := wstore.DBGet[*waveobj.Tab](ctx, tabId)
	if err != nil {
		log.Printf("conductor: loading worker %s to record its answer: %v", tabId, err)
		return
	}
	if tab == nil {
		return
	}
	oid := effortstore.BareOID(tab.Meta.GetString(agentworker.MetaWorkerInitiative, ""))
	if oid == "" {
		return
	}
	err = effortstore.Update(ctx, oid, func(e *waveobj.Effort) error {
		jarvis.RecordInitiativeEvent(e, jarvis.EffortEvent_WorkerAnswered, attachedChunk(e, tabId), jarvis.WorkerAnsweredText(tabId, text), nowMs())
		return nil
	})
	if err != nil && !errors.Is(err, wstore.ErrNotFound) {
		log.Printf("conductor: recording the answer to worker %s on initiative %s: %v", tabId, oid, err)
	}
}

// attachedChunk is the label of the chunk the worker in tabId is attached to, "" when none.
func attachedChunk(e *waveobj.Effort, tabId string) string {
	for _, c := range e.Chunks {
		for _, w := range c.WorkRefs {
			if workerRef(w, tabId) {
				return c.Label
			}
		}
	}
	return ""
}

// sameTab matches an attached tab id, full or the short form `wsh agents list` prints, to a tab's id.
func sameTab(attached, tabId string) bool {
	return len(attached) >= runIdLen && strings.HasPrefix(tabId, attached)
}

// Post owes the conductor one line (an "initiative:" line, or "brainstorm: approved") and delivers it. A var so
// tests in other packages replace it.
var Post = func(ctx context.Context, effortOID, line string) {}

// NoteStatus is the agent-status feed: the conductor's session state, its kickoff's form and the usage limits are read
// from it.
func NoteStatus(ctx context.Context, data *baseds.AgentStatusData) {
	attachKickoffForm(ctx, data)
	noteSession(ctx, data)
	noteUsage(ctx, data)
}

// EffortOf names the initiative whose conductor, or whose conductor's worker, owns the block.
func EffortOf(ctx context.Context, blockORef string) (string, bool) {
	oref, err := waveobj.ParseORef(blockORef)
	if err != nil || oref.OType != waveobj.OType_Block {
		return "", false
	}
	tabId, err := wstore.DBFindTabForBlockId(ctx, oref.OID)
	if err != nil || tabId == "" {
		return "", false
	}
	for range maxWorkerDepth {
		tab, err := wstore.DBGet[*waveobj.Tab](ctx, tabId)
		if err != nil || tab == nil {
			return "", false
		}
		if oid := effortstore.BareOID(tab.Meta.GetString(waveobj.MetaKey_SessionConductor, "")); oid != "" {
			return oid, true
		}
		if tabId = agentworker.ParentOf(tab); tabId == "" {
			return "", false
		}
	}
	return "", false
}

var registerOnce sync.Once

// StartLoops settles the conductors the previous wavesrv left, registers the conductor's event handlers once and
// ticks its session and usage upkeep each minute.
func StartLoops(ctx context.Context) {
	// before any terminal resync, which StartLoops precedes at server start
	settleAtBoot(ctx)
	registerOnce.Do(registerEvents)
	go func() {
		t := time.NewTicker(tickEvery)
		defer t.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case <-t.C:
				sessionTick(ctx)
				usageTick(ctx)
			}
		}
	}()
}
