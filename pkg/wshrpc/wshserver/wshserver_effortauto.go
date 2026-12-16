// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package wshserver

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/wavetermdev/waveterm/pkg/conductor"
	"github.com/wavetermdev/waveterm/pkg/effortauto"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/memroots"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/wavebase"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wcore"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// the files Arc writes beside an autonomous initiative (effortstore.WriteFile kinds)
const (
	kickoffFileKind = "kickoff"
	reportFileKind  = "report"
)

// startConductor opens an initiative's conductor tab; a var so tests start no session.
var startConductor = conductor.Start

// reopenConductor opens a tab resuming the session of an initiative's closed conductor; a var for the same reason.
var reopenConductor = conductor.Reopen

// tabOpCtx is the context a conductor tab's open or close runs on, and what follows it: its own bound, not the
// request's (5 s by default), which a busy launch or close outlasts. Cut midway, the open would drop the record it
// was made for, and the close would leave a conductor nothing records.
func tabOpCtx(ctx context.Context) (context.Context, context.CancelFunc) {
	return context.WithTimeout(context.WithoutCancel(ctx), jarvis.RunWorkerSpawnTimeout)
}

// startLock makes one press at a time start an initiative's conductor, its first or the one replacing a closed one,
// from reading that it has none to recording the new one.
var startLock sync.Mutex

// branchOps names what is changing an initiative's branch or ending its work, by its oid: a hand off, a Continue, a
// finish or a merge. A merge runs for minutes and ends by removing the tree a hand off or a Continue in between would
// have given a conductor; a finish in the middle of a Continue would end what the user just continued.
var branchOps sync.Map

const (
	branchOp_Handoff  = "a hand off of the initiative is running"
	branchOp_Continue = "the user is continuing the initiative"
	branchOp_Finish   = "the initiative's report is being filed"
	branchOp_Merge    = "the initiative's branch is being merged"
)

// claimBranch takes the initiative's branch for op, or refuses with the op that has it. It never waits.
func claimBranch(oid, op string) (release func(), err error) {
	if running, taken := branchOps.LoadOrStore(oid, op); taken {
		return nil, fmt.Errorf("EC-AUTO-BUSY: %s; try again once it ends", running)
	}
	return func() { branchOps.Delete(oid) }, nil
}

// initiativeProjectPath is the folder of an initiative's project; a var so tests point it at a temp repository.
var initiativeProjectPath = func(name string) (string, error) {
	path, ok := memroots.RegistryProjects()[name]
	if name == "" || !ok {
		return "", fmt.Errorf("EC-AUTO-PROJECT: the initiative's project %q is not a registered project, so it has no branch to land on", name)
	}
	return wavebase.ExpandHomeDirSafe(path), nil
}

func (ws *WshServer) EffortAutoCommand(ctx context.Context, data wshrpc.CommandEffortAutoData) (*wshrpc.CommandEffortMutateRtnData, error) {
	data.EffortOID = effortstore.BareOID(data.EffortOID)
	switch data.Action {
	case effortauto.Action_Start:
		return startAutonomy(ctx, data)
	case effortauto.Action_Handoff:
		return handoffAutonomy(ctx, data)
	case effortauto.Action_Finish:
		return finishAutonomy(ctx, data)
	case effortauto.Action_Standing:
		return standingAutonomy(ctx, data)
	case effortauto.Action_Leave:
		return leaveAutonomy(ctx, data.EffortOID)
	case effortauto.Action_Reopen:
		return reopenAutonomy(ctx, data.EffortOID, data.WorkspaceId)
	case effortauto.Action_Continue:
		return continueAutonomy(ctx, data)
	}
	return actOnAutonomy(ctx, data.EffortOID, data.Action, effortauto.Facts{}, pressedWorkspace(data), nil)
}

// pressedWorkspace is the workspace of the window the action was pressed in.
func pressedWorkspace(data wshrpc.CommandEffortAutoData) func(context.Context) (string, error) {
	return func(context.Context) (string, error) {
		if data.WorkspaceId == "" {
			return "", fmt.Errorf("EC-AUTO-WORKSPACE: the initiative's conductor tab was closed; workspaceid is required to open one")
		}
		return data.WorkspaceId, nil
	}
}

// actOnAutonomy applies a user's action as applyAutonomy does. One that owes a conductor whose tab was closed a line
// first opens a conductor in workspace, which receives that line and every one owed meanwhile.
func actOnAutonomy(ctx context.Context, oid, action string, f effortauto.Facts, workspace func(context.Context) (string, error), then func(*waveobj.Effort) error) (*wshrpc.CommandEffortMutateRtnData, error) {
	e, err := effortstore.Get(ctx, oid)
	if err == nil && conductorClosed(ctx, e) {
		startLock.Lock()
		defer startLock.Unlock()
		// the press this one waited for may have answered the initiative
		e, err = effortstore.Get(ctx, oid)
	}
	if err != nil {
		return nil, goneAsState(err)
	}
	if !conductorClosed(ctx, e) {
		return applyAutonomy(ctx, e.OID, action, f, then)
	}
	line, err := effortauto.Apply(e.Autonomy.Clone(), action, f)
	if err != nil || line == "" {
		return applyAutonomy(ctx, e.OID, action, f, then)
	}
	workspaceId, err := workspace(ctx)
	if err != nil {
		return nil, err
	}
	ctx, cancel := tabOpCtx(ctx)
	defer cancel()
	tabId, err := openForAction(ctx, e, action, workspaceId)
	if err != nil {
		return nil, err
	}
	rtn, err := applyAutonomy(ctx, e.OID, action, f, func(s *waveobj.Effort) error {
		// a line owed meanwhile may have opened a replacement (replaceLocked does not take startLock)
		if s.Autonomy.Conductor != e.Autonomy.Conductor {
			return fmt.Errorf("%w: the initiative got another conductor while this one started (tab %s)", effortauto.ErrState, tabId)
		}
		s.Autonomy.Conductor, s.Autonomy.Workspace = waveobj.MakeORef(waveobj.OType_Tab, tabId).String(), workspaceId
		if then != nil {
			return then(s)
		}
		return nil
	})
	if err != nil {
		// unrecorded, it would be a conductor nothing feeds or stops
		if cerr := closeConductorTab(ctx, waveobj.MakeORef(waveobj.OType_Tab, tabId).String()); cerr != nil {
			log.Printf("effort %s: closing the unrecorded new conductor %s: %v", oid, tabId, cerr)
		}
		return nil, err
	}
	return rtn, nil
}

// openForAction opens the conductor an action on an initiative with a closed one needs: a new one, or on a Resume to
// the kickoff the closed one, since the talk is in its session.
func openForAction(ctx context.Context, e *waveobj.Effort, action, workspaceId string) (string, error) {
	if action == effortauto.Action_Resume && e.Autonomy.PausedFrom == waveobj.EffortAuto_Kickoff && e.Autonomy.Session != "" {
		tabId, err := reopenConductor(ctx, e.OID, workspaceId)
		if err != nil {
			return "", fmt.Errorf("reopening the conductor: %w", err)
		}
		return tabId, nil
	}
	tabId, err := startConductor(ctx, e.OID, workspaceId, e.Autonomy.Harness, "")
	if err != nil {
		return "", fmt.Errorf("starting a new conductor: %w", err)
	}
	return tabId, nil
}

// reopenAutonomy gives an initiative whose conductor's tab was closed that conductor back: a tab in workspaceId resuming
// its session, recorded as the conductor. One whose tab is open is returned as it is.
func reopenAutonomy(ctx context.Context, oid, workspaceId string) (*wshrpc.CommandEffortMutateRtnData, error) {
	startLock.Lock()
	defer startLock.Unlock()
	e, err := effortstore.Get(ctx, oid)
	if err != nil {
		return nil, goneAsState(err)
	}
	if e.Autonomy == nil {
		return nil, fmt.Errorf("%w: the initiative is not autonomous", effortauto.ErrState)
	}
	if !conductor.Gone(ctx, e.Autonomy.Conductor) {
		return &wshrpc.CommandEffortMutateRtnData{Effort: e}, nil
	}
	if conductor.Elsewhere(ctx, e.Autonomy) {
		return nil, fmt.Errorf("EC-AUTO-REOPEN: the conductor runs on another machine; go to it there")
	}
	if e.Autonomy.Session == "" {
		return nil, fmt.Errorf("EC-AUTO-REOPEN: the conductor's session was not recorded when its tab closed, so it cannot be reopened")
	}
	if workspaceId == "" {
		return nil, fmt.Errorf("EC-AUTO-WORKSPACE: workspaceid is required to reopen the conductor")
	}
	ctx, cancel := tabOpCtx(ctx)
	defer cancel()
	tabId, err := reopenConductor(ctx, oid, workspaceId)
	if err != nil {
		return nil, fmt.Errorf("reopening the conductor: %w", err)
	}
	var updated *waveobj.Effort
	err = effortstore.Update(ctx, oid, func(s *waveobj.Effort) error {
		if s.Autonomy == nil {
			return fmt.Errorf("%w: the initiative left the mode while its conductor reopened (tab %s)", effortauto.ErrState, tabId)
		}
		// a line owed meanwhile may have opened a replacement (replaceLocked does not take startLock)
		if s.Autonomy.Conductor != e.Autonomy.Conductor {
			return fmt.Errorf("%w: the initiative got another conductor while this one reopened (tab %s)", effortauto.ErrState, tabId)
		}
		s.Autonomy.Conductor, s.Autonomy.Workspace = waveobj.MakeORef(waveobj.OType_Tab, tabId).String(), workspaceId
		updated = s
		return nil
	})
	if err != nil {
		// unrecorded, it would be a conductor nothing feeds or stops
		if cerr := closeConductorTab(ctx, waveobj.MakeORef(waveobj.OType_Tab, tabId).String()); cerr != nil {
			log.Printf("effort %s: closing the unrecorded reopened conductor %s: %v", oid, tabId, cerr)
		}
		return nil, err
	}
	return &wshrpc.CommandEffortMutateRtnData{Effort: updated}, nil
}

// conductorClosed reports an autonomous initiative whose conductor's tab was closed here. Another machine's conductor
// is not in this store either, and is owed its lines like a live one.
func conductorClosed(ctx context.Context, e *waveobj.Effort) bool {
	return e.Autonomy != nil && conductor.Gone(ctx, e.Autonomy.Conductor) && !conductor.Elsewhere(ctx, e.Autonomy)
}

// goneAsState makes the store's error for a deleted initiative an ErrState too: it takes no action any more.
func goneAsState(err error) error {
	if errors.Is(err, wstore.ErrNotFound) {
		return fmt.Errorf("%w: %w", effortauto.ErrState, err)
	}
	return err
}

// applyAutonomy applies action to the stored record, then (when given) fills the rest of the effort in the same
// write, and delivers the line it owes the conductor. An error from then refuses the whole write.
func applyAutonomy(ctx context.Context, oid, action string, f effortauto.Facts, then func(*waveobj.Effort) error) (*wshrpc.CommandEffortMutateRtnData, error) {
	var owe string
	var updated *waveobj.Effort
	err := effortstore.Update(ctx, oid, func(e *waveobj.Effort) error {
		if e.Autonomy == nil {
			return fmt.Errorf("%w: the initiative is not autonomous", effortauto.ErrState)
		}
		f.Chunks, f.Now = len(e.Chunks), time.Now().UnixMilli()
		line, err := effortauto.ApplyTo(e, action, f)
		if err != nil {
			return err
		}
		if then != nil {
			if err := then(e); err != nil {
				return err
			}
		}
		owe, updated = line, e
		return nil
	})
	if err != nil {
		return nil, goneAsState(err)
	}
	// after the write: Post records the line on the same effort, and the store's lock is not reentrant
	if owe != "" {
		conductor.Post(ctx, oid, owe)
	}
	return &wshrpc.CommandEffortMutateRtnData{Effort: updated}, nil
}

// checkAutonomy refuses action on e before anything outside the record (a branch, a file) is made for it.
func checkAutonomy(e *waveobj.Effort, action string, f effortauto.Facts) error {
	if e.Autonomy == nil {
		return fmt.Errorf("%w: the initiative is not autonomous", effortauto.ErrState)
	}
	f.Chunks = len(e.Chunks)
	_, err := effortauto.Apply(e.Autonomy.Clone(), action, f)
	return err
}

// startAutonomy switches an existing initiative into the mode and starts its conductor on a kickoff for what is left.
func startAutonomy(ctx context.Context, data wshrpc.CommandEffortAutoData) (*wshrpc.CommandEffortMutateRtnData, error) {
	if data.WorkspaceId == "" {
		return nil, fmt.Errorf("EC-AUTO-WORKSPACE: workspaceid is required to start a conductor")
	}
	err := effortstore.Update(ctx, data.EffortOID, func(e *waveobj.Effort) error {
		a, err := effortauto.Start(e.Autonomy, "", data.Runtime, time.Now().UnixMilli())
		if err != nil {
			return err
		}
		e.Autonomy = a
		return nil
	})
	if err != nil {
		return nil, err
	}
	return launchConductor(ctx, data.EffortOID, data.WorkspaceId)
}

// launchConductor starts an initiative's first conductor and records its tab. A conductor that cannot start takes the
// autonomy record with it, leaving an ordinary initiative.
func launchConductor(ctx context.Context, oid, workspaceId string) (*wshrpc.CommandEffortMutateRtnData, error) {
	startLock.Lock()
	defer startLock.Unlock()
	e, err := effortstore.Get(ctx, oid)
	if err != nil {
		return nil, goneAsState(err)
	}
	if e.Autonomy == nil {
		return nil, fmt.Errorf("%w: the initiative left the mode before its conductor started", effortauto.ErrState)
	}
	// a Pause then Resume that got the lock first started it. One closed since was closed by the user, whose Resume
	// starts the next; its close cleared the tab and kept the workspace.
	if e.Autonomy.Conductor != "" || e.Autonomy.Workspace != "" {
		return &wshrpc.CommandEffortMutateRtnData{Effort: e}, nil
	}
	ctx, cancel := tabOpCtx(ctx)
	defer cancel()
	tabId, err := startConductor(ctx, e.OID, workspaceId, e.Autonomy.Harness, "")
	if err != nil {
		if uerr := effortstore.Update(ctx, e.OID, func(s *waveobj.Effort) error {
			s.Autonomy = nil
			return nil
		}); uerr != nil {
			log.Printf("effort %s: removing the autonomy record of a conductor that did not start: %v", e.OID, uerr)
		}
		return nil, fmt.Errorf("starting the conductor: %w", err)
	}
	var updated *waveobj.Effort
	err = effortstore.Update(ctx, e.OID, func(s *waveobj.Effort) error {
		if s.Autonomy == nil {
			return fmt.Errorf("%w: the initiative left the mode while its conductor started (tab %s)", effortauto.ErrState, tabId)
		}
		// recorded now, not only at its close, so a tab that vanishes without one still reads as this Arc's (Elsewhere)
		s.Autonomy.Conductor, s.Autonomy.Workspace = waveobj.MakeORef(waveobj.OType_Tab, tabId).String(), workspaceId
		updated = s
		return nil
	})
	if err != nil {
		return nil, err
	}
	return &wshrpc.CommandEffortMutateRtnData{Effort: updated}, nil
}

// handoffAutonomy ends the kickoff: it saves the kickoff file, makes the initiative branch on the branch landing, or
// takes up the one an earlier hand off left, and puts the initiative in auto with its chunk total as the check-in
// baseline.
func handoffAutonomy(ctx context.Context, data wshrpc.CommandEffortAutoData) (*wshrpc.CommandEffortMutateRtnData, error) {
	release, err := claimBranch(data.EffortOID, branchOp_Handoff)
	if err != nil {
		return nil, err
	}
	defer release()
	e, err := effortstore.Get(ctx, data.EffortOID)
	if err != nil {
		return nil, err
	}
	facts := effortauto.Facts{Landing: data.Landing, Done: data.Done}
	if err := checkAutonomy(e, effortauto.Action_Handoff, facts); err != nil {
		return nil, err
	}
	var project, branch, tree string
	var created bool
	if data.Landing == effortauto.Landing_Branch {
		if project, err = initiativeProjectPath(e.Project); err != nil {
			return nil, err
		}
		if branch, tree, created, err = effortauto.CreateBranch(ctx, project, e.OID); err != nil {
			return nil, err
		}
	}
	undoBranch := func() {
		// one it took up holds landed work
		if !created {
			return
		}
		if rerr := effortauto.RemoveBranch(ctx, project, e.OID); rerr != nil {
			log.Printf("effort %s: removing the branch of a hand off that failed: %v", e.OID, rerr)
		}
	}
	kickoff := effortauto.KickoffFile(e.Title, effortauto.Kickoff{Done: data.Done, NotDoing: data.NotDoing, FailedIf: data.FailedIf, Landing: data.Landing})
	path, err := effortstore.WriteFile(ctx, e.OID, kickoffFileKind, []byte(kickoff))
	if err != nil {
		undoBranch()
		return nil, err
	}
	rtn, err := applyAutonomy(ctx, e.OID, effortauto.Action_Handoff, facts, func(s *waveobj.Effort) error {
		s.Autonomy.Kickoff, s.Autonomy.Branch, s.Autonomy.Worktree = path, branch, tree
		s.Autonomy.Done, s.Autonomy.NotDoing, s.Autonomy.FailedIf = data.Done, data.NotDoing, data.FailedIf
		if branch != "" {
			s.KeptBranch = nil
		}
		return nil
	})
	if err != nil {
		undoBranch()
		return nil, err
	}
	return rtn, nil
}

// continueAutonomy takes a stopped or finished initiative up again, with no kickoff: on the branch landing it first
// takes its branch up, or makes it again when a merge removed it.
func continueAutonomy(ctx context.Context, data wshrpc.CommandEffortAutoData) (*wshrpc.CommandEffortMutateRtnData, error) {
	release, err := claimBranch(data.EffortOID, branchOp_Continue)
	if err != nil {
		return nil, err
	}
	defer release()
	e, err := effortstore.Get(ctx, data.EffortOID)
	if err != nil {
		return nil, goneAsState(err)
	}
	facts := effortauto.Facts{Next: data.Next}
	if err := checkAutonomy(e, effortauto.Action_Continue, facts); err != nil {
		return nil, err
	}
	if conductor.Elsewhere(ctx, e.Autonomy) {
		return nil, fmt.Errorf("EC-AUTO-CONTINUE: the conductor runs on another machine; continue it there")
	}
	// a checkout cut off by the request's budget would leave a branch its undo has no time to remove
	ctx, cancel := tabOpCtx(ctx)
	defer cancel()
	var project, branch, tree string
	var created bool
	if e.Autonomy.Landing == effortauto.Landing_Branch {
		if project, err = initiativeProjectPath(e.Project); err != nil {
			return nil, err
		}
		if branch, tree, created, err = effortauto.CreateBranch(ctx, project, e.OID); err != nil {
			return nil, err
		}
	}
	rtn, err := actOnAutonomy(ctx, e.OID, effortauto.Action_Continue, facts, pressedWorkspace(data), func(s *waveobj.Effort) error {
		s.Autonomy.Branch, s.Autonomy.Worktree = branch, tree
		if s.Status == "active" {
			return nil
		}
		return jarvis.ApplyEffortOps(s, []wshrpc.EffortOp{{Op: "setStatus", Status: "active"}}, "continued", time.Now().UnixMilli())
	})
	if err != nil && created {
		undoCtx, cancel := tabOpCtx(ctx)
		defer cancel()
		if rerr := effortauto.RemoveBranch(undoCtx, project, e.OID); rerr != nil {
			log.Printf("effort %s: removing the branch of a continue that failed: %v", e.OID, rerr)
		}
	}
	return rtn, err
}

// finishAutonomy takes the conductor's final report: review on the branch landing, done on main.
func finishAutonomy(ctx context.Context, data wshrpc.CommandEffortAutoData) (*wshrpc.CommandEffortMutateRtnData, error) {
	if data.Report == "" || strings.TrimSpace(data.Summary) == "" {
		return nil, fmt.Errorf("EC-AUTO-FINISH: finish needs the report file and a summary line")
	}
	release, err := claimBranch(data.EffortOID, branchOp_Finish)
	if err != nil {
		return nil, err
	}
	defer release()
	e, err := effortstore.Get(ctx, data.EffortOID)
	if err != nil {
		return nil, err
	}
	facts := effortauto.Facts{ReportData: data.ReportData}
	if err := checkAutonomy(e, effortauto.Action_Finish, facts); err != nil {
		return nil, err
	}
	if tab := tabOfBlock(ctx, data.SourceBlock); tab == "" || tab != e.Autonomy.Conductor {
		return nil, fmt.Errorf("EC-AUTO-FINISH: only the initiative's conductor finishes it")
	}
	b, err := os.ReadFile(data.Report)
	if err != nil {
		return nil, fmt.Errorf("EC-AUTO-FINISH: reading the report: %w", err)
	}
	path, err := effortstore.WriteFile(ctx, e.OID, reportFileKind, b)
	if err != nil {
		return nil, err
	}
	noCommits := branchOnMain(ctx, e) != ""
	now := time.Now().UnixMilli()
	return applyAutonomy(ctx, e.OID, effortauto.Action_Finish, facts, func(s *waveobj.Effort) error {
		s.Autonomy.Report, s.Autonomy.Summary, s.Autonomy.NoCommits = path, strings.TrimSpace(data.Summary), noCommits
		if s.Autonomy.State != waveobj.EffortAuto_Done {
			return nil
		}
		// through the op, so the status change gets its note and event like any other
		if err := jarvis.ApplyEffortOpsAs(s, []wshrpc.EffortOp{{Op: "setStatus", Status: "done"}}, "", now, jarvis.NoteAuthor{Who: "agent"}); err != nil {
			log.Printf("effort %s: marking a finished initiative done: %v", s.OID, err)
		}
		return nil
	})
}

// standingAutonomy takes the conductor's account of where the initiative stands. Only its conductor writes it, so a
// worker or the user's agent cannot overwrite it. It records no event: a status must not make itself stale.
func standingAutonomy(ctx context.Context, data wshrpc.CommandEffortAutoData) (*wshrpc.CommandEffortMutateRtnData, error) {
	facts := effortauto.Facts{Standing: data.Standing}
	e, err := effortstore.Get(ctx, data.EffortOID)
	if err != nil {
		return nil, goneAsState(err)
	}
	if err := checkAutonomy(e, effortauto.Action_Standing, facts); err != nil {
		return nil, err
	}
	if tab := tabOfBlock(ctx, data.SourceBlock); tab == "" || tab != e.Autonomy.Conductor {
		return nil, fmt.Errorf("EC-AUTO-STANDING: only the initiative's conductor sets its status")
	}
	return applyAutonomy(ctx, e.OID, effortauto.Action_Standing, facts, nil)
}

// leaveAutonomy makes an autonomous initiative ordinary again, from any state: it drops the record, with the lines
// owed to the conductor, then closes the conductor's tab. Its workers keep running, and a branch landing's branch
// and worktree stay on disk, recorded as KeptBranch unless all its commits are on main.
func leaveAutonomy(ctx context.Context, oid string) (*wshrpc.CommandEffortMutateRtnData, error) {
	e, err := effortstore.Get(ctx, oid)
	if err != nil {
		return nil, goneAsState(err)
	}
	nothingKept := branchOnMain(ctx, e)
	var conductorORef string
	var updated *waveobj.Effort
	// a conductor mid-start records its tab under this lock; dropping the record meanwhile would leave it unrecorded
	startLock.Lock()
	err = effortstore.Update(ctx, oid, func(e *waveobj.Effort) error {
		if e.Autonomy == nil {
			return fmt.Errorf("%w: the initiative is not autonomous", effortauto.ErrState)
		}
		// a branch handed off since git was read is kept: its work was not looked at
		if a := e.Autonomy; a.Branch != "" && a.Branch != nothingKept {
			e.KeptBranch = &waveobj.EffortKeptBranch{Branch: a.Branch, Worktree: a.Worktree, KeptTs: time.Now().UnixMilli(), Merge: a.Merge}
		}
		conductorORef, e.Autonomy, updated = e.Autonomy.Conductor, nil, e
		// only a conductor is woken, so a wake left set would show as pending and never fire
		var clears []wshrpc.EffortOp
		for _, c := range e.Chunks {
			if c.WakeTs != 0 {
				clears = append(clears, wshrpc.EffortOp{Op: "setChunkWake", Chunk: c.Label})
			}
		}
		return jarvis.ApplyEffortOps(e, clears, "", time.Now().UnixMilli())
	})
	startLock.Unlock()
	if err != nil {
		return nil, goneAsState(err)
	}
	// after the write, so the tab's close hook finds no record to pause
	ctx, cancel := tabOpCtx(ctx)
	defer cancel()
	if err := closeConductorTab(ctx, conductorORef); err != nil {
		return nil, fmt.Errorf("the initiative is no longer autonomous, but its conductor's tab stays open: %w", err)
	}
	return &wshrpc.CommandEffortMutateRtnData{Effort: updated}, nil
}

// branchOnMain is the branch of e's conductor when main has all its commits, or when it is gone; "" when main lacks
// some, git cannot say, or it has none.
func branchOnMain(ctx context.Context, e *waveobj.Effort) string {
	if e.Autonomy == nil || e.Autonomy.Branch == "" {
		return ""
	}
	// Arc merged it itself, which needs no git to say
	if m := e.Autonomy.Merge; m != nil && m.State == orchestrate.LandState_Landed {
		return e.Autonomy.Branch
	}
	project, err := initiativeProjectPath(e.Project)
	if err == nil {
		var ahead bool
		if ahead, err = orchestrate.BranchAhead(ctx, project, e.Autonomy.Branch); err == nil && !ahead {
			return e.Autonomy.Branch
		}
	}
	if err != nil {
		log.Printf("effort %s: reading whether main has the commits of %s, so it is taken as lacking some: %v", e.OID, e.Autonomy.Branch, err)
	}
	return ""
}

// closeConductorTab closes a "tab:<id>"; a conductor whose tab is already closed ("" or in no workspace) needs nothing.
func closeConductorTab(ctx context.Context, conductorORef string) error {
	oref, err := waveobj.ParseORef(conductorORef)
	if err != nil || oref.OType != waveobj.OType_Tab {
		return nil
	}
	workspaceId, err := wstore.DBFindWorkspaceForTabId(ctx, oref.OID)
	if err != nil {
		return fmt.Errorf("finding the workspace of tab %s: %w", oref.OID, err)
	}
	if workspaceId == "" {
		return nil
	}
	_, err = wcore.DeleteTab(ctx, workspaceId, oref.OID, false)
	return err
}

// EffortRegroundCommand is the opening a compaction dropped, for the calling conductor's SessionStart hook.
func (ws *WshServer) EffortRegroundCommand(ctx context.Context, data wshrpc.CommandEffortRegroundData) (*wshrpc.CommandEffortRegroundRtnData, error) {
	return &wshrpc.CommandEffortRegroundRtnData{Text: conductor.Reground(ctx, data.BlockORef)}, nil
}

// tabOfBlock is the "tab:<id>" holding a "block:<id>", "" when there is none.
func tabOfBlock(ctx context.Context, blockORef string) string {
	oref, err := waveobj.ParseORef(blockORef)
	if err != nil || oref.OType != waveobj.OType_Block {
		return ""
	}
	tabId, err := wstore.DBFindTabForBlockId(ctx, oref.OID)
	if err != nil || tabId == "" {
		return ""
	}
	return waveobj.MakeORef(waveobj.OType_Tab, tabId).String()
}

// conductorInitiative is the initiative whose conductor, or a worker under it, owns the block, with its autonomy
// record; "" for any other block, and for an initiative that is gone.
func conductorInitiative(ctx context.Context, blockORef string) (string, *waveobj.EffortAutonomy, error) {
	oid, ok := conductor.EffortOf(ctx, blockORef)
	if !ok {
		return "", nil, nil
	}
	e, err := effortstore.Get(ctx, oid)
	if errors.Is(err, wstore.ErrNotFound) {
		return "", nil, nil
	}
	if err != nil {
		return "", nil, fmt.Errorf("reading the conductor's initiative %s: %w", oid, err)
	}
	return oid, e.Autonomy, nil
}
