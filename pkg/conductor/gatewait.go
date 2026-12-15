// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package conductor

import (
	"context"
	"errors"
	"log"
	"slices"

	"github.com/wavetermdev/waveterm/pkg/agentworker"
	"github.com/wavetermdev/waveterm/pkg/effortauto"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
)

// NoteStart records what became of a start the conductor itself asked for. One the gate refused is what the initiative
// now waits for, the latest only; an admitted one of key (err nil) ends the wait for the same start. Any other failure
// says nothing about room.
func NoteStart(ctx context.Context, effortOID string, key memgate.Key, err error) {
	if err == nil {
		clearGateWait(ctx, effortOID, func(w *waveobj.EffortGateWait) bool { return keyOf(w) == key })
		return
	}
	setGateWait(ctx, effortOID, err, false)
}

// noteOwnStart records what became of a start of the conductor's own session that the tick retries: refused by the
// gate, it waits as its own; anything else ends that wait.
func noteOwnStart(ctx context.Context, effortOID string, err error) {
	if !setGateWait(ctx, effortOID, err, true) {
		clearGateWait(ctx, effortOID, func(w *waveobj.EffortGateWait) bool { return w.Own })
	}
}

func keyOf(w *waveobj.EffortGateWait) memgate.Key {
	return memgate.Key{Project: w.Project, Role: w.Role}
}

// setGateWait records err as the initiative's wait when the gate made it, and reports whether it did. The same start
// refused again keeps the wait it has, so a retry each minute does not write the initiative each minute.
func setGateWait(ctx context.Context, effortOID string, err error, own bool) bool {
	var refusal *agentworker.GateRefusal
	if !errors.As(err, &refusal) {
		return false
	}
	w := waveobj.EffortGateWait{Resource: refusal.Resource, Project: refusal.Key.Project, Role: refusal.Key.Role, Own: own, Ts: nowMs()}
	changeGateWait(ctx, effortOID, func(a *waveobj.EffortAutonomy) bool {
		if a.GateWait != nil {
			same := w
			same.Ts = a.GateWait.Ts
			if same == *a.GateWait {
				return false
			}
		}
		a.GateWait = &w
		return true
	})
	return true
}

func clearGateWait(ctx context.Context, effortOID string, ends func(*waveobj.EffortGateWait) bool) {
	changeGateWait(ctx, effortOID, func(a *waveobj.EffortAutonomy) bool {
		if a.GateWait == nil || !ends(a.GateWait) {
			return false
		}
		a.GateWait = nil
		return true
	})
}

// changeGateWait writes the initiative only when change reports it changed something. A failure is logged: the start
// it is about went its own way already.
func changeGateWait(ctx context.Context, effortOID string, change func(*waveobj.EffortAutonomy) bool) {
	err := effortstore.Update(ctx, effortOID, func(e *waveobj.Effort) error {
		if e.Autonomy == nil || !change(e.Autonomy) {
			return errUnchanged
		}
		return nil
	})
	if err != nil && !errors.Is(err, errUnchanged) {
		log.Printf("conductor: recording what initiative %s waits for at the gate: %v", effortOID, err)
	}
}

// settleGateWait ends e's wait at the gate when its reason is over, bringing e up to date as oweDueWakes does. The
// conductor's own ends once its session runs, however it was started, or once nothing is owed it any more; any other
// owes the room line once the gate would admit the refused start.
func settleGateWait(ctx context.Context, e *waveobj.Effort) {
	if e.Autonomy.GateWait == nil {
		return
	}
	settle := func(a *waveobj.EffortAutonomy) bool {
		if line := effortauto.DueRoom(a, func(w *waveobj.EffortGateWait) bool { return memgate.WouldAdmit(keyOf(w)) }); line != "" {
			a.Pending = append(a.Pending, line)
			return true
		}
		return false
	}
	if e.Autonomy.GateWait.Own {
		s := sessionOf(ctx, e.Autonomy.Conductor)
		runs := s != nil && sessionRunning(s.blockId)
		settle = func(a *waveobj.EffortAutonomy) bool {
			if a.GateWait == nil || !a.GateWait.Own || (!runs && len(a.Pending)+len(a.PersonHeld) > 0) {
				return false
			}
			a.GateWait = nil
			return true
		}
	}
	changeGateWait(ctx, e.OID, func(a *waveobj.EffortAutonomy) bool {
		changed := settle(a)
		e.Autonomy.GateWait, e.Autonomy.Pending = a.GateWait, slices.Clone(a.Pending)
		return changed
	})
}
