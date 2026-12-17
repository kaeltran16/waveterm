// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Package jobs is the store and the routing of the long commands an agent starts with `wsh job start`, and of the
// owned jobs a worker runs its own commands as. Every write to a job goes through it, so every change publishes the
// whole record as a job:update event.
//
// It is the low layer: it imports neither pkg/agentworker nor pkg/conductor, which set ToAgent and ToConductor
// in init. An ended job owes one line to one party; TakeLine is how a deliverer takes it, so two paths can never
// both deliver it. An attached job's end is awaited instead: its worker's Wait takes it, or a Detach turns it into an
// owed line, whichever comes first.
package jobs

import (
	"context"
	"errors"
	"fmt"
	"log"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// Job.End values; "" while the job runs.
const (
	EndExited  = "exited"
	EndKilled  = "killed"  // from its row
	EndCutoff  = "cutoff"  // by an Arc restart
	EndTimeout = "timeout" // an attached start's limit reached
	EndStopped = "stopped" // with its worker
)

// Job.LineState values; "" while the job runs. A held or notified line stays unread on the job's row until the user
// dismisses it or a deliverer takes it.
const (
	LineOwed      = "owed"
	LineAwaited   = "awaited" // an attached job's end, kept for its worker's wait
	LineDelivered = "delivered"
	LineHeld      = "held"
	LineNotified  = "notified"
)

// seams the packages above this one set in init. A nil seam declines, which leaves the line owed.
var (
	// ToConductor offers a chunk job's line to its initiative's conductor and reports whether it took the line
	// (the initiative is live and autonomous); a conductor that took it delivers it itself.
	ToConductor func(ctx context.Context, job *waveobj.Job) bool
	// ToAgent delivers the line to the agent that started the job (the plain chain, which also holds the line for a
	// killed agent and notifies for one Arc cannot resume).
	ToAgent func(ctx context.Context, job *waveobj.Job)
)

// errUnchanged aborts an update that finds nothing to change, so it writes and publishes nothing.
var errUnchanged = errors.New("jobs: unchanged")

// ErrWentBackground refuses a wait on an owned job its worker detached from.
var ErrWentBackground = errors.New("went background: its end line comes when it ends")

// a wait rereads a running job this often
const waitPoll = 100 * time.Millisecond

func publish(job *waveobj.Job) {
	rec := *job
	wps.Broker.Publish(wps.WaveEvent{Event: wps.Event_JobUpdate, Data: &rec})
}

func Get(ctx context.Context, oid string) (*waveobj.Job, error) {
	return wstore.DBMustGet[*waveobj.Job](ctx, oid)
}

func All(ctx context.Context) ([]*waveobj.Job, error) {
	return wstore.DBGetAllObjsByType[*waveobj.Job](ctx, waveobj.OType_Job)
}

// Insert stores a new job, giving it an oid when it has none, and publishes it.
func Insert(ctx context.Context, job *waveobj.Job) error {
	if job.OID == "" {
		job.OID = uuid.NewString()
	}
	if job.Meta == nil {
		job.Meta = waveobj.MetaMapType{}
	}
	if err := wstore.DBInsert(ctx, job); err != nil {
		return err
	}
	publish(job)
	return nil
}

// Update applies fn to the stored job in one transaction, persists it, then publishes the new record. An error from
// fn leaves the job as it was.
func Update(ctx context.Context, oid string, fn func(*waveobj.Job) error) (*waveobj.Job, error) {
	var updated *waveobj.Job
	err := wstore.DBUpdateFnErr(ctx, oid, func(job *waveobj.Job) error {
		if err := fn(job); err != nil {
			return err
		}
		updated = job
		return nil
	})
	if errors.Is(err, errUnchanged) {
		return Get(ctx, oid)
	}
	if err != nil {
		return nil, err
	}
	publish(updated)
	return updated, nil
}

func Delete(ctx context.Context, oid string) error {
	return wstore.DBDelete(ctx, waveobj.OType_Job, oid)
}

// TakeLine moves a job's line from owed to the state to (delivered, held or notified) and reports whether this call
// did: it fails for any caller after the first, and for a line in any other state.
func TakeLine(ctx context.Context, oid, to string) (bool, error) {
	if !slices.Contains([]string{LineDelivered, LineHeld, LineNotified}, to) {
		return false, fmt.Errorf("jobs: a line cannot be taken to %q", to)
	}
	took := false
	_, err := Update(ctx, oid, func(job *waveobj.Job) error {
		if job.LineState != LineOwed {
			return errUnchanged
		}
		job.LineState = to
		took = true
		return nil
	})
	return took, err
}

// Dismiss marks a held or notified line read; a job in any other state is left as it is.
func Dismiss(ctx context.Context, oid string) error {
	_, err := Update(ctx, oid, func(job *waveobj.Job) error {
		if job.LineState != LineHeld && job.LineState != LineNotified {
			return errUnchanged
		}
		job.LineState = LineDelivered
		return nil
	})
	return err
}

// Rows are the jobs the cockpit shows: running, or ended with a line still unread.
func Rows(ctx context.Context) ([]*waveobj.Job, error) {
	all, err := All(ctx)
	if err != nil {
		return nil, err
	}
	return slices.DeleteFunc(all, func(j *waveobj.Job) bool {
		return j.End != "" && j.LineState != LineHeld && j.LineState != LineNotified
	}), nil
}

// RunningStartedBy returns the jobs, owned ones included, that the agent in tabId started and that still run, but
// chunk jobs.
func RunningStartedBy(ctx context.Context, tabId string) []*waveobj.Job {
	all, err := All(ctx)
	if err != nil {
		log.Printf("jobs: listing the jobs tab %s started: %v", tabId, err)
		return nil
	}
	return slices.DeleteFunc(all, func(j *waveobj.Job) bool {
		return j.TabId != tabId || j.EffortOID != "" || j.End != ""
	})
}

// Ended routes the line of a job that has just ended. A chunk job goes to its conductor first and to the plain
// chain only when the conductor declines; a plain job goes straight to the plain chain. A seam nobody has set
// leaves the line owed.
func Ended(ctx context.Context, job *waveobj.Job) {
	if job.EffortOID != "" && ToConductor != nil && ToConductor(ctx, job) {
		return
	}
	if ToAgent != nil {
		ToAgent(ctx, job)
	}
}

// OwnedBy returns the owned jobs of the worker in tabId that still run.
func OwnedBy(ctx context.Context, tabId string) []*waveobj.Job {
	return slices.DeleteFunc(RunningStartedBy(ctx, tabId), func(j *waveobj.Job) bool { return !j.Owned })
}

// OwnedEndedAt is when the latest ended owned job of the worker in tabId ended, 0 for none.
func OwnedEndedAt(ctx context.Context, tabId string) int64 {
	all, err := All(ctx)
	if err != nil {
		log.Printf("jobs: listing the owned jobs tab %s ended: %v", tabId, err)
		return 0
	}
	var at int64
	for _, j := range all {
		if j.TabId == tabId && j.Owned && j.End != "" {
			at = max(at, j.EndedTs)
		}
	}
	return at
}

// Wait waits up to max on an owned job of the worker in tabId. A job that ended attached comes back with its awaited
// line taken, so its worker hears its end from this wait and from nothing else; a stopped one comes back as it is;
// one still running comes back at max with its output's tail. A job that went background is refused with
// ErrWentBackground, as is any job whose end this tab cannot take.
func Wait(ctx context.Context, oid, tabId string, max time.Duration) (*waveobj.Job, string, error) {
	deadline := time.Now().Add(max)
	for {
		job, err := Get(ctx, oid)
		if err != nil {
			return nil, "", fmt.Errorf("waiting on job %s: %w", oid, err)
		}
		switch {
		case job.TabId != tabId:
			return nil, "", fmt.Errorf("job %s belongs to another tab", oid)
		case !job.Owned:
			return nil, "", fmt.Errorf("job %s was started with wsh job start: its end line comes when it ends", oid)
		case job.End == EndStopped:
			return job, "", nil
		case !job.Attached && job.LineState != LineAwaited:
			return nil, "", fmt.Errorf("job %s %w", oid, ErrWentBackground)
		case job.LineState == LineAwaited:
			took, err := takeAwaited(ctx, oid)
			if err != nil || took != nil {
				return took, "", err
			}
			// a detach took it first; the next read refuses it as gone background
			continue
		case job.End != "":
			return nil, "", fmt.Errorf("job %s's end was already delivered", oid)
		}
		if !time.Now().Before(deadline) {
			return job, tail(job.OutputPath), nil
		}
		select {
		case <-ctx.Done():
			return nil, "", ctx.Err()
		case <-time.After(min(waitPoll, time.Until(deadline))):
		}
	}
}

// takeAwaited moves an awaited line to delivered and returns the job, or nil when its line was no longer awaited.
func takeAwaited(ctx context.Context, oid string) (*waveobj.Job, error) {
	took := false
	job, err := Update(ctx, oid, func(j *waveobj.Job) error {
		if j.LineState != LineAwaited {
			return errUnchanged
		}
		j.LineState = LineDelivered
		took = true
		return nil
	})
	if err != nil || !took {
		return nil, err
	}
	return job, nil
}

// Detach turns each attached job of the worker in tabId into a background job: one still running routes its line
// when it ends, and one whose end was awaited routes it now.
func Detach(ctx context.Context, tabId string) {
	all, err := All(ctx)
	if err != nil {
		log.Printf("jobs: listing the jobs tab %s attached: %v", tabId, err)
		return
	}
	for _, job := range all {
		if job.TabId != tabId || !job.Attached {
			continue
		}
		owed := false
		detached, err := Update(ctx, job.OID, func(j *waveobj.Job) error {
			if !j.Attached || (j.End != "" && j.LineState != LineAwaited) {
				return errUnchanged
			}
			j.Attached = false
			if j.LineState == LineAwaited {
				j.LineState = LineOwed
				owed = true
			}
			return nil
		})
		if err != nil {
			log.Printf("jobs: detaching job %s: %v", job.OID, err)
			continue
		}
		if owed {
			Ended(ctx, detached)
		}
	}
}
