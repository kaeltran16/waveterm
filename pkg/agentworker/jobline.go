// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentworker

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"strings"
	"time"

	"github.com/wavetermdev/waveterm/pkg/jobs"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// MetaUserKilled is block meta: the user ended the agent's process from the Resource Manager. Arc never resumes it
// for a job's line, which waits held until the agent runs again; the mark clears then.
const MetaUserKilled = "agent:userkilled"

// userKillExitWindow is how long after a Resource Manager kill began the agent's exit is read as that kill's: the
// exit reaches the hook through the block's process wait, well inside it.
const userKillExitWindow = 10 * time.Second

func init() {
	jobs.ToAgent = deliverJobLine
}

var (
	// userKills holds, under lifeMu, per block, when a Resource Manager kill of its processes began.
	userKills = map[string]time.Time{}
	// waitingLines holds, under lifeMu, the oid of each owed line whose agent had a prompt open, with its tab: the
	// line goes out at that agent's next status that can take it, or is routed again when its tab closes. Lost at a
	// restart, whose boot routes every owed line again.
	waitingLines = map[string]string{}
)

var errLineMoved = errors.New("the job's line is no longer in the state expected")

// NoteUserKill records that a Resource Manager kill of the block's processes begins, so the agent's exit that follows
// marks it MetaUserKilled. Noted before the kill, since the exit can be heard before the kill returns; forget drops
// the note for a kill that terminated nothing.
func NoteUserKill(blockId string) (forget func()) {
	lifeMu.Lock()
	defer lifeMu.Unlock()
	at := now()
	maps.DeleteFunc(userKills, func(_ string, t time.Time) bool { return at.Sub(t) > userKillExitWindow })
	userKills[blockId] = at
	return func() {
		lifeMu.Lock()
		defer lifeMu.Unlock()
		if userKills[blockId].Equal(at) {
			delete(userKills, blockId)
		}
	}
}

// markUserKilledLocked marks the block of an agent whose process exited just after a Resource Manager kill, and stops
// the owned jobs of its tab: the user ended the agent they ran for.
func markUserKilledLocked(ctx context.Context, tabId, blockId string) {
	at, noted := userKills[blockId]
	if !noted {
		return
	}
	delete(userKills, blockId)
	if now().Sub(at) > userKillExitWindow {
		return
	}
	if err := setBlockMeta(ctx, blockId, MetaUserKilled, true); err != nil {
		logErr("marking agent block %s killed by the user: %v", blockId, err)
	}
	jobs.StopOwned(ctx, tabId)
}

// deliverJobLine is jobs.ToAgent: the line goes to the starting agent's tab while it is open, else to its parent's
// while that is open, else to the user as a notification. A stopped agent is resumed with the line as its prompt,
// outside lifeMu, which a resume's stop and start take.
func deliverJobLine(ctx context.Context, job *waveobj.Job) {
	lifeMu.Lock()
	resume, tab, blockId := routeJobLineLocked(ctx, job)
	lifeMu.Unlock()
	if resume == nil {
		return
	}
	if err := resume(ctx, tab.OID, job.Line); err != nil {
		logErr("resuming %s for the line of job %s: %v", tab.OID, job.OID, err)
		if moveLine(ctx, job.OID, jobs.LineDelivered, jobs.LineHeld) {
			notifyJobLine(job, blockId, fmt.Sprintf("Arc could not resume its agent (%v); the line waits on the job's row.", err))
		}
	}
}

// routeJobLineLocked delivers, holds or notifies the job's line, or takes it for a resume and returns the resume.
func routeJobLineLocked(ctx context.Context, job *waveobj.Job) (resume func(context.Context, string, string) error, tab *waveobj.Tab, blockId string) {
	tab, blockId = jobLineTarget(ctx, job)
	if tab == nil {
		if takeLine(ctx, job.OID, jobs.LineNotified) {
			notifyJobLine(job, "", "The agent that started it and its parent are both closed; the line is on the job's row.")
		}
		return nil, nil, ""
	}
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	if err != nil || block == nil {
		logErr("loading agent block %s for the line of job %s: %v", blockId, job.OID, err)
		return nil, nil, ""
	}
	switch {
	case block.Meta.GetBool(MetaUserKilled, false):
		holdJobLine(ctx, job, blockId, "You stopped its agent from the Resource Manager; the line waits on the job's row until the agent runs again.")
	case ConductorNotice != nil && tab.Meta.HasKey(waveobj.MetaKey_SessionConductor):
		if takeLine(ctx, job.OID, jobs.LineDelivered) && !ConductorNotice(ctx, tab.OID, job.Line) && moveLine(ctx, job.OID, jobs.LineDelivered, jobs.LineHeld) {
			notifyJobLine(job, blockId, "Its conductor could not take the line; it waits on the job's row.")
		}
	case agentLive(tab.OID, blockId):
		if promptOpen(tab.OID, blockId) {
			waitingLines[job.OID] = tab.OID
			return nil, nil, ""
		}
		if takeLine(ctx, job.OID, jobs.LineDelivered) {
			deliverNotice(blockId, job.Line)
		}
	case shellRunning(blockId):
		// its agent quit back to its shell: a resume would replace the shell, and typed text would run as a command
		holdJobLine(ctx, job, blockId, "Its agent has quit to its shell; the line waits on the job's row until the agent runs again.")
	default:
		if _, err := resumeArgs(tab, block, ""); err != nil {
			holdJobLine(ctx, job, blockId, "Arc cannot resume its agent; the line waits on the job's row until the agent runs again.")
			return nil, nil, ""
		}
		if !takeLine(ctx, job.OID, jobs.LineDelivered) {
			return nil, nil, ""
		}
		if ParentOf(tab) != "" {
			return ResumeWorker, tab, blockId
		}
		return ResumeSession, tab, blockId
	}
	return nil, nil, ""
}

// jobLineTarget is the tab that hears a job's line: the starting agent's while it is open, else its parent's while
// that is open; nil for neither.
func jobLineTarget(ctx context.Context, job *waveobj.Job) (*waveobj.Tab, string) {
	for _, tabId := range []string{job.TabId, job.ParentTabId} {
		if tab, blockId := loadTab(ctx, tabId); !parentGone(tab, tabId) {
			return tab, blockId
		}
	}
	return nil, ""
}

// jobLinesOnRunLocked handles an agent that reports running: its user-kill mark clears, and once no prompt is open it
// gets every line that waited on its prompt and every line held for it.
func jobLinesOnRunLocked(ctx context.Context, tab *waveobj.Tab, blockId string) {
	clearUserKilledLocked(ctx, blockId)
	if promptOpen(tab.OID, blockId) {
		return
	}
	for oid, tabId := range waitingLines {
		if tabId != tab.OID {
			continue
		}
		delete(waitingLines, oid)
		if job, err := jobs.Get(ctx, oid); err != nil {
			logErr("loading job %s for its waiting line: %v", oid, err)
		} else if takeLine(ctx, oid, jobs.LineDelivered) {
			sendJobLineLocked(ctx, tab.OID, blockId, job.Line)
		}
	}
	for _, job := range heldJobLines(ctx) {
		if target, _ := jobLineTarget(ctx, job); target == nil || target.OID != tab.OID {
			continue
		}
		if moveLine(ctx, job.OID, jobs.LineHeld, jobs.LineDelivered) {
			sendJobLineLocked(ctx, tab.OID, blockId, job.Line)
		}
	}
}

// takeWaitingLinesLocked removes and returns the job lines waiting on the tab's prompt.
func takeWaitingLinesLocked(tabId string) []string {
	var oids []string
	for oid, waitTab := range waitingLines {
		if waitTab == tabId {
			oids = append(oids, oid)
			delete(waitingLines, oid)
		}
	}
	return oids
}

// rerouteWaitingLines routes again each line that waited on a closing tab's prompt, outside lifeMu, which
// deliverJobLine takes: with the tab gone it reaches the parent's tab or becomes a notification.
func rerouteWaitingLines(ctx context.Context, oids []string) {
	for _, oid := range oids {
		job, err := jobs.Get(ctx, oid)
		if err != nil {
			logErr("loading job %s to route its line past a closed tab: %v", oid, err)
			continue
		}
		deliverJobLine(ctx, job)
	}
}

func clearUserKilledLocked(ctx context.Context, blockId string) {
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	if err != nil || block == nil || !block.Meta.GetBool(MetaUserKilled, false) {
		return
	}
	if err := setBlockMeta(ctx, blockId, MetaUserKilled, false); err != nil {
		logErr("clearing the user-kill mark of agent block %s: %v", blockId, err)
	}
}

// sendJobLineLocked types the line into a running agent, a conductor's through ConductorNotice.
func sendJobLineLocked(ctx context.Context, tabId, blockId, line string) {
	if ConductorNotice == nil || !ConductorNotice(ctx, tabId, line) {
		deliverNotice(blockId, line)
	}
}

// heldJobLines are the jobs whose line is held. Found by query, not by loading every job: an agent's every status
// report runs this.
func heldJobLines(ctx context.Context) []*waveobj.Job {
	ids, err := wstore.WithReadTxRtn(ctx, func(tx *wstore.TxWrap) ([]string, error) {
		var ids []string
		tx.Select(&ids, `SELECT oid FROM db_job WHERE json_extract(data, '$.linestate') = ?`, jobs.LineHeld)
		return ids, tx.Err
	})
	if err != nil {
		logErr("finding the held job lines: %v", err)
		return nil
	}
	var out []*waveobj.Job
	for _, id := range ids {
		if job, err := jobs.Get(ctx, id); err != nil {
			logErr("loading job %s: %v", id, err)
		} else {
			out = append(out, job)
		}
	}
	return out
}

func holdJobLine(ctx context.Context, job *waveobj.Job, blockId, why string) {
	if takeLine(ctx, job.OID, jobs.LineHeld) {
		notifyJobLine(job, blockId, why)
	}
}

// takeLine is jobs.TakeLine, false on an error, which it logs.
func takeLine(ctx context.Context, oid, to string) bool {
	took, err := jobs.TakeLine(ctx, oid, to)
	if err != nil {
		logErr("taking the line of job %s: %v", oid, err)
	}
	return took
}

// moveLine moves a job's line from one state to another and reports whether this call did: jobs.TakeLine for a line
// that is not owed.
func moveLine(ctx context.Context, oid, from, to string) bool {
	_, err := jobs.Update(ctx, oid, func(job *waveobj.Job) error {
		if job.LineState != from {
			return errLineMoved
		}
		job.LineState = to
		return nil
	})
	if err != nil && !errors.Is(err, errLineMoved) {
		logErr("moving the line of job %s from %s to %s: %v", oid, from, to, err)
	}
	return err == nil
}

// notifyJobLine tells the user of a job's line no agent heard: its first line, and why.
func notifyJobLine(job *waveobj.Job, blockId, why string) {
	title, _, _ := strings.Cut(job.Line, "\n")
	data := wshrpc.NotifyCommandData{Title: title, Message: why, Level: "info"}
	if blockId != "" {
		data.ORef = waveobj.MakeORef(waveobj.OType_Block, blockId).String()
	}
	wps.Broker.Publish(wps.WaveEvent{Event: wps.Event_Notify, Data: data})
}
