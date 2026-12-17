// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package jarvis

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/jobs"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const RunWorkerSpawnTimeout = 60 * time.Second

var destroyBlockController = blockcontroller.DestroyBlockController

// StopRunWorker abandons a worker for good: it disarms the worker's tab and stops the owned jobs it runs, whose lines
// are dropped, since routing one would resume the worker. Its plain jobs keep running.
func StopRunWorker(ctx context.Context, workerORef string) error {
	tabId, err := workerTabId(workerORef)
	if err != nil {
		return err
	}
	err = DisarmRunWorker(ctx, workerORef)
	jobs.StopOwned(ctx, tabId)
	return err
}

func workerTabId(workerORef string) (string, error) {
	oref, err := waveobj.ParseORef(workerORef)
	if err != nil {
		return "", fmt.Errorf("bad worker oref %q: %w", workerORef, err)
	}
	if oref.OType != waveobj.OType_Tab {
		return "", fmt.Errorf("bad worker oref %q: expected tab", workerORef)
	}
	return oref.OID, nil
}

// DisarmRunWorker ends a worker's process so nothing restarts it, and leaves its jobs running: a parked or settled
// worker is resumed by its owned job's end line, as by a plain job's.
func DisarmRunWorker(ctx context.Context, workerORef string) error {
	tabId, err := workerTabId(workerORef)
	if err != nil {
		return err
	}
	tab, err := wstore.DBMustGet[*waveobj.Tab](ctx, tabId)
	// a finished worker's tab can already be closed; with no tab there is nothing left running to stop
	if errors.Is(err, wstore.ErrNotFound) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("loading tab %q: %w", workerORef, err)
	}
	// the disarm reaches the frontend at once, so a stopped worker reads stopped without a reload
	ctx, flush := CollectUpdates(ctx)
	defer flush()
	var errs []error
	for _, blockId := range tab.BlockIds {
		// clearing runonstart alone is not a durable stop: the block keeps its controller name, and any
		// ResyncController - the frontend issues one whenever the block renders - builds a fresh
		// controller that starts the command again, a forced resync ignoring runonstart entirely. With no
		// controller name resync destroys instead of creating, so a stopped worker cannot come back; only a
		// resume, which re-arms the block, starts it again.
		meta := waveobj.MetaMapType{
			waveobj.MetaKey_Controller:    "",
			waveobj.MetaKey_CmdRunOnStart: false,
			waveobj.MetaKey_CmdRunOnce:    false,
		}
		if _, err := wstore.UpdateObjectMeta(ctx, waveobj.MakeORef(waveobj.OType_Block, blockId), meta, false); err != nil {
			errs = append(errs, fmt.Errorf("disarming block %s: %w", blockId, err))
			continue
		}
		destroyBlockController(blockId)
	}
	return errors.Join(errs...)
}

func StopRunWorkers(ctx context.Context, run *waveobj.Run) error {
	var errs []error
	for i := range run.Phases {
		for _, workerORef := range run.Phases[i].WorkerOrefs {
			if err := StopRunWorker(ctx, workerORef); err != nil {
				errs = append(errs, fmt.Errorf("%s: %w", workerORef, err))
			}
		}
	}
	return errors.Join(errs...)
}
