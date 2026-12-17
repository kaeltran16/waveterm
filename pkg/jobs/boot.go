// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package jobs

import (
	"context"
	"log"
	"os"
	"time"

	"github.com/wavetermdev/waveterm/pkg/panichandler"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

const (
	// an ended job's record and output are kept this long
	retention  = 7 * 24 * time.Hour
	sweepEvery = time.Hour
)

// StartAtBoot cuts off every job the restart killed, routes every line still owed, and sweeps old jobs now and
// hourly. Call it once the deliverers are running.
func StartAtBoot(ctx context.Context) {
	cutOffAndRoute(ctx)
	sweep(ctx, time.Now())
	go func() {
		defer func() {
			panichandler.PanicHandler("jobs:sweep", recover())
		}()
		ticker := time.NewTicker(sweepEvery)
		defer ticker.Stop()
		for {
			select {
			case <-ctx.Done():
				return
			case now := <-ticker.C:
				sweep(ctx, now)
			}
		}
	}()
}

// cutOffAndRoute marks each job still recorded running as cut off by the restart, with its line, turns every attached
// or awaited job into a background one owing its line (no wait outlives the restart), then routes every line still
// owed, each once.
func cutOffAndRoute(ctx context.Context) {
	all, err := All(ctx)
	if err != nil {
		log.Printf("jobs: listing jobs at boot: %v", err)
		return
	}
	now := time.Now().UnixMilli()
	for i, job := range all {
		if job.End != "" && job.LineState != LineAwaited {
			continue
		}
		cut, err := Update(ctx, job.OID, func(j *waveobj.Job) error {
			if j.End == "" {
				j.End, j.EndedTs = EndCutoff, now
				j.Line = endLine(j, tail(j.OutputPath))
			}
			j.Attached = false
			j.LineState = LineOwed
			return nil
		})
		if err != nil {
			log.Printf("jobs: marking job %s cut off: %v", job.OID, err)
			continue
		}
		all[i] = cut
	}
	for _, job := range all {
		if job.LineState == LineOwed {
			Ended(ctx, job)
		}
	}
}

// sweep deletes each job that ended more than the retention ago, with its output file.
func sweep(ctx context.Context, now time.Time) {
	all, err := All(ctx)
	if err != nil {
		log.Printf("jobs: listing jobs to sweep: %v", err)
		return
	}
	cutoff := now.Add(-retention).UnixMilli()
	for _, job := range all {
		if job.End == "" || job.EndedTs >= cutoff {
			continue
		}
		if job.OutputPath != "" {
			if err := os.Remove(job.OutputPath); err != nil && !os.IsNotExist(err) {
				log.Printf("jobs: removing the output of job %s: %v", job.OID, err)
				continue
			}
		}
		if err := Delete(ctx, job.OID); err != nil {
			log.Printf("jobs: deleting job %s: %v", job.OID, err)
		}
	}
}
