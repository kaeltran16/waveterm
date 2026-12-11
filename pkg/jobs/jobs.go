// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Package jobs is the store and the routing of the long commands an agent starts with `wsh job start`. Every
// write to a job goes through it, so every change publishes the whole record as a job:update event.
//
// It is the low layer: it imports neither pkg/agentworker nor pkg/conductor, which set ToAgent and ToConductor
// in init. An ended job owes one line to one party; TakeLine is how a deliverer takes it, so two paths can never
// both deliver it.
package jobs

import (
	"context"
	"errors"
	"fmt"
	"log"
	"slices"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// Job.End values; "" while the job runs.
const (
	EndExited = "exited"
	EndKilled = "killed" // from its row
	EndCutoff = "cutoff" // by an Arc restart
)

// Job.LineState values; "" while the job runs. A held or notified line stays unread on the job's row until the user
// dismisses it or a deliverer takes it.
const (
	LineOwed      = "owed"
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

// RunningStartedBy returns the plain jobs the agent in tabId started that are still running.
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
