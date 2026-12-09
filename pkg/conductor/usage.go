// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"errors"
	"log"
	"time"

	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

const (
	// rateLimitedHarness is the harness whose account limits the claude status line reports; an empty harness
	// is the launcher's default, claude
	rateLimitedHarness = "claude"
	limitPct           = 100
	lineUsageReset     = "initiative: usage limit reset"
)

// errUnchanged leaves an effortstore.Update unwritten when the stored record no longer needs the change.
var errUnchanged = errors.New("unchanged")

// noteUsage reads the rate limits of one claude status: a window at 100 puts the auto initiatives in usage.
func noteUsage(ctx context.Context, data *baseds.AgentStatusData) {
	resetTs := limitResetTs(data.Usage)
	if resetTs == 0 {
		return
	}
	forEachAutonomous(ctx, func(a *waveobj.EffortAutonomy) bool {
		if a.Harness != "" && a.Harness != rateLimitedHarness {
			return false
		}
		switch {
		case a.State == waveobj.EffortAuto_Auto:
			a.State = waveobj.EffortAuto_Usage
			a.UsageResetTs = resetTs
		case a.State == waveobj.EffortAuto_Usage && resetTs > a.UsageResetTs:
			a.UsageResetTs = resetTs
		default:
			return false
		}
		return true
	}, nil)
}

// usageTick returns usage-held initiatives to auto once their window has reset.
func usageTick(ctx context.Context) {
	now := time.Now().UnixMilli()
	forEachAutonomous(ctx, func(a *waveobj.EffortAutonomy) bool {
		if a.State != waveobj.EffortAuto_Usage || a.UsageResetTs > now {
			return false
		}
		a.State = waveobj.EffortAuto_Auto
		a.UsageResetTs = 0
		return true
	}, func(effortOID string) {
		Post(ctx, effortOID, lineUsageReset)
	})
}

// limitResetTs is when the windows at their limit all reset (ms), 0 when none is at its limit. A window at
// its limit with no reset time is skipped: without one nothing could return the initiative to auto. So is one whose
// reset has passed: a status line can still carry the numbers cached at the limit, and the window has rolled over.
func limitResetTs(u *baseds.AgentUsage) int64 {
	if u == nil {
		return 0
	}
	now := time.Now().UnixMilli()
	var resetTs int64
	for _, w := range []struct {
		pct   *float64
		reset *int64
	}{{u.FiveHourPct, u.FiveHourReset}, {u.WeekPct, u.WeekReset}} {
		if w.pct == nil || *w.pct < limitPct || w.reset == nil {
			continue
		}
		if reset := *w.reset * int64(time.Second/time.Millisecond); reset > now {
			resetTs = max(resetTs, reset)
		}
	}
	return resetTs
}

// forEachAutonomous applies change to each autonomous initiative's record under the store's lock; a change
// that returns false writes nothing. changed runs after the write, outside the lock, since Post updates the
// same effort.
func forEachAutonomous(ctx context.Context, change func(*waveobj.EffortAutonomy) bool, changed func(effortOID string)) {
	efforts, err := effortstore.GetAll(ctx)
	if err != nil {
		log.Printf("conductor: listing initiatives: %v", err)
		return
	}
	for _, e := range efforts {
		// this Arc's usage limit is its own: another machine's conductor runs on that machine's
		if e.Autonomy == nil || !hostedHere(ctx, e.Autonomy) || !change(e.Autonomy.Clone()) {
			continue
		}
		err := effortstore.Update(ctx, e.OID, func(cur *waveobj.Effort) error {
			if cur.Autonomy == nil || !change(cur.Autonomy) {
				return errUnchanged
			}
			return nil
		})
		if errors.Is(err, errUnchanged) {
			continue
		}
		if err != nil {
			log.Printf("conductor: initiative %s: %v", e.OID, err)
			continue
		}
		if changed != nil {
			changed(e.OID)
		}
	}
}
