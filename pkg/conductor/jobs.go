// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"errors"
	"fmt"
	"log"
	"slices"
	"strings"

	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/effortauto"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jobs"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// Effort.Status values of an initiative the user finished or archived
const (
	effortDone     = "done"
	effortArchived = "archived"
)

// jobToConductor is jobs.ToConductor. An initiative in auto hosted here is owed the chunk job's line, delivered as a due
// wake is; one in any other live state keeps it owed for the tick to owe once it is back in auto. A settled initiative
// declines it, so the plain chain carries it.
func jobToConductor(ctx context.Context, job *waveobj.Job) bool {
	e, err := effortstore.Get(ctx, effortstore.BareOID(job.EffortOID))
	if errors.Is(err, wstore.ErrNotFound) {
		return false
	}
	if err != nil {
		// still owed: the tick tries again
		log.Printf("conductor: loading initiative %s for job %s: %v", job.EffortOID, job.OID, err)
		return true
	}
	if settled(e) {
		return false
	}
	mu.Lock()
	defer mu.Unlock()
	if oweJobLines(ctx, e, []*waveobj.Job{job}) {
		deliverLocked(ctx, e.OID)
	}
	return true
}

// settled reports an initiative whose conductor will never hear a job's line: finished (review is a finish that
// lands on a branch), archived or no longer autonomous.
func settled(e *waveobj.Effort) bool {
	if e.Autonomy == nil || e.Status == effortDone || e.Status == effortArchived {
		return true
	}
	return e.Autonomy.State == waveobj.EffortAuto_Review || e.Autonomy.State == waveobj.EffortAuto_Done
}

// oweJobLines owes e's conductor the lines of those of owed that are its chunk jobs, when e is in auto and hosted here,
// taking each line first so no other path delivers it; e's owed lines are brought up to date, as oweDueWakes does. It
// reports whether it owed any.
func oweJobLines(ctx context.Context, e *waveobj.Effort, owed []*waveobj.Job) bool {
	a := e.Autonomy
	if a == nil || a.State != waveobj.EffortAuto_Auto || !hostedHere(ctx, a) {
		return false
	}
	owedAny := false
	for _, j := range owed {
		if effortstore.BareOID(j.EffortOID) != e.OID {
			continue
		}
		took, err := jobs.TakeLine(ctx, j.OID, jobs.LineDelivered)
		if err != nil {
			log.Printf("conductor: taking the line of job %s: %v", j.OID, err)
			continue
		}
		if !took {
			continue
		}
		if err := oweJobLine(ctx, e, jobLine(j)); err != nil {
			log.Printf("conductor: owing the line of job %s to initiative %s: %v", j.OID, e.OID, err)
			untakeLine(ctx, j.OID)
			continue
		}
		owedAny = true
	}
	return owedAny
}

func oweJobLine(ctx context.Context, e *waveobj.Effort, line string) error {
	var pending []string
	err := effortstore.Update(ctx, e.OID, func(cur *waveobj.Effort) error {
		if cur.Autonomy == nil {
			return fmt.Errorf("initiative %s is not autonomous", e.OID)
		}
		cur.Autonomy.Pending = append(cur.Autonomy.Pending, line)
		pending = slices.Clone(cur.Autonomy.Pending)
		return nil
	})
	if err == nil {
		e.Autonomy.Pending = pending
	}
	return err
}

// untakeLine returns a line taken for an owe that failed to owed, so the next tick tries again.
func untakeLine(ctx context.Context, oid string) {
	_, err := jobs.Update(ctx, oid, func(j *waveobj.Job) error {
		if j.LineState != jobs.LineDelivered {
			return fmt.Errorf("its line went %q meanwhile", j.LineState)
		}
		j.LineState = jobs.LineOwed
		return nil
	})
	if err != nil {
		log.Printf("conductor: returning the line of job %s to owed, it is lost: %v", oid, err)
	}
}

// jobLine is a chunk job's line as its conductor reads it: the chunk named after the job's id.
func jobLine(j *waveobj.Job) string {
	word, rest, _ := strings.Cut(j.Line, " ")
	id, rest, _ := strings.Cut(rest, " ")
	return effortauto.Line(word + " " + id + " on " + j.Chunk + " " + rest)
}

// owedChunkJobs are the chunk jobs whose line no party has taken yet.
func owedChunkJobs(ctx context.Context) []*waveobj.Job {
	all, err := jobs.All(ctx)
	if err != nil {
		log.Printf("conductor: listing jobs: %v", err)
		return nil
	}
	return slices.DeleteFunc(all, func(j *waveobj.Job) bool { return j.EffortOID == "" || j.LineState != jobs.LineOwed })
}

// declineSettledJobs sends the owed lines of chunk jobs whose initiative settled while they waited down the plain
// chain. Called without mu: that chain delivers to conductor tabs through takeNotice.
func declineSettledJobs(ctx context.Context, efforts []*waveobj.Effort, owed []*waveobj.Job) {
	if jobs.ToAgent == nil {
		return
	}
	for _, j := range owed {
		oid := effortstore.BareOID(j.EffortOID)
		i := slices.IndexFunc(efforts, func(e *waveobj.Effort) bool { return e.OID == oid })
		if i >= 0 && !settled(efforts[i]) {
			continue
		}
		// a file GetAll skipped as malformed is not a deleted initiative
		if i < 0 {
			if _, err := effortstore.Get(ctx, oid); !errors.Is(err, wstore.ErrNotFound) {
				continue
			}
		}
		jobs.ToAgent(ctx, j)
	}
}

// jobRunning reports a running job that keeps the conductor busy: one of its initiative's chunks, or one started by its
// tab or one of its workers' tabs, a parked worker included.
func jobRunning(ctx context.Context, oid, tabId string) bool {
	all, err := jobs.All(ctx)
	if err != nil {
		// read as running: a missed idle line costs less than a false one
		log.Printf("conductor: listing jobs for initiative %s: %v", oid, err)
		return true
	}
	tabs := []string{tabId}
	for _, w := range agentworker.WorkerTabs(ctx, tabId) {
		tabs = append(tabs, w.OID)
	}
	return slices.ContainsFunc(all, func(j *waveobj.Job) bool {
		return j.End == "" && (effortstore.BareOID(j.EffortOID) == oid || slices.Contains(tabs, j.TabId))
	})
}
