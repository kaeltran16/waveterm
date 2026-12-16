// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"errors"
	"log"
	"slices"
	"strings"

	"github.com/wavetermdev/waveterm/pkg/agentmsg"
	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// A conductor's workers outlive its tab: until the initiative's next conductor takes them over, their notices are owed to
// the initiative itself.

// initiativeTakes is agentworker.InitiativeTakes: the worker's initiative is still to have a conductor, opened here. One
// whose record names a conductor's tab that is gone waits for nothing the owed line could reach.
func initiativeTakes(ctx context.Context, worker *waveobj.Tab) bool {
	e := initiativeOf(ctx, worker)
	return e != nil && !settled(e) && hostedHere(ctx, e.Autonomy)
}

// initiativeNotice is agentworker.InitiativeNotice: it owes the notice to the worker's initiative and, in a state that
// runs on, opens a conductor with it, as a run's landing does. It runs under agentworker's lifeMu, so that runs apart.
func initiativeNotice(ctx context.Context, worker *waveobj.Tab, notice string) bool {
	oid := effortstore.BareOID(worker.Meta.GetString(agentworker.MetaWorkerInitiative, ""))
	err := effortstore.Update(ctx, oid, func(e *waveobj.Effort) error {
		if settled(e) {
			return errUnchanged
		}
		e.Autonomy.Pending = append(e.Autonomy.Pending, notice)
		return nil
	})
	if err != nil {
		if !errors.Is(err, errUnchanged) {
			log.Printf("conductor: owing the notice of worker %s to initiative %s: %v", worker.OID, oid, err)
		}
		return false
	}
	// a parent still in the store is closing now, and creating a tab writes back the workspace's tab list it read before: a
	// conductor opened meanwhile could put the closed tab back into it. The next tick opens it.
	if parent, err := wstore.DBGet[*waveobj.Tab](ctx, agentworker.ParentOf(worker)); err == nil && parent == nil {
		deliverApart(oid)
	}
	return true
}

// OwesNoticeOf reports a worker whose notice its initiative still owes to its next conductor, which reads the answer in
// the worker's tab.
func OwesNoticeOf(ctx context.Context, worker *waveobj.Tab) bool {
	e := initiativeOf(ctx, worker)
	return e != nil && !settled(e) && slices.ContainsFunc(e.Autonomy.Pending, func(line string) bool {
		return agentmsg.IsAgentMessage(line) && strings.Contains(line, worker.OID)
	})
}

// takeOverWorkers puts every conductor's worker whose parent's tab is gone under its initiative's recorded conductor,
// which then reads, answers and closes it, and hears its notices, as its own.
func takeOverWorkers(ctx context.Context) {
	agentworker.AdoptWorkers(ctx, func(worker *waveobj.Tab) string {
		e := initiativeOf(ctx, worker)
		if e == nil || e.Autonomy == nil {
			return ""
		}
		if s := sessionOf(ctx, e.Autonomy.Conductor); s != nil {
			return s.tabId
		}
		return ""
	})
}

// noteWorkers takes stranded workers over when a conductor's turn opens or ends. It runs before the status is noted on
// the session, whose busy mark tells an opening turn from one under way.
func noteWorkers(ctx context.Context, data *baseds.AgentStatusData) {
	if data == nil || data.ORef == "" {
		return
	}
	oid, blockId := conductorOfStatus(ctx, data.ORef)
	if oid == "" {
		return
	}
	if promptState(data.State) || (data.State == baseds.AgentState_Working && !busyMarked(ctx, blockId)) {
		takeOverWorkers(ctx)
	}
}

// initiativeOf loads the initiative a worker is stamped with, nil when it has none or it is gone.
func initiativeOf(ctx context.Context, worker *waveobj.Tab) *waveobj.Effort {
	oid := effortstore.BareOID(worker.Meta.GetString(agentworker.MetaWorkerInitiative, ""))
	if oid == "" {
		return nil
	}
	e, err := effortstore.Get(ctx, oid)
	if err != nil {
		if !errors.Is(err, wstore.ErrNotFound) {
			log.Printf("conductor: loading initiative %s of worker %s: %v", oid, worker.OID, err)
		}
		return nil
	}
	return e
}
