// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentask

import (
	"errors"
	"fmt"
	"slices"
	"sync"
	"time"

	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/wps"
)

// ErrNoPendingPermission is DeliverPermission's refusal when the named request is not waiting: it was
// answered in the terminal, retired, or never raised.
var ErrNoPendingPermission = errors.New("no pending permission prompt")

// ErrPermissionQueued is DeliverPermission's refusal when more than one request waits on the block. The
// TUI shows only one of them, and keys typed for another would answer the one on screen.
var ErrPermissionQueued = errors.New("more than one permission prompt waiting")

const (
	permChoiceYes        = "Yes"
	permChoiceNo         = "No, tell Claude what to do"
	permChoiceEditsAll   = "Yes, allow edits this session"
	permChoiceBashAll    = "Yes, don't ask again for this command"
	permChoiceSessionAll = "Yes, don't ask again this session"
	permChoicePlanAuto   = "Yes, and use auto mode"
	permChoicePlanManual = "Yes, manually approve edits"
	permChoicePlanNo     = "No, keep planning"
	toolExitPlanMode     = "ExitPlanMode"
)

var planApprovalChoices = []string{permChoicePlanAuto, permChoicePlanManual, permChoicePlanNo}

// escape rejects Claude's permission prompt, as its last "No" option does
var escape = []byte{0x1b}

var editTools = map[string]bool{"Edit": true, "Write": true, "MultiEdit": true, "NotebookEdit": true}

// PermissionChoices is the option list Claude Code's permission prompt shows for a tool, in its order, so
// the band's labels and the index typed into the prompt come from one place. The middle "don't ask again"
// option appears only when the request carried permission_suggestions; plan approval always has three.
func PermissionChoices(toolName string, hasSuggestions bool) []string {
	if toolName == toolExitPlanMode {
		return slices.Clone(planApprovalChoices)
	}
	if !hasSuggestions {
		return []string{permChoiceYes, permChoiceNo}
	}
	middle := permChoiceSessionAll
	switch {
	case editTools[toolName]:
		middle = permChoiceEditsAll
	case toolName == "Bash":
		middle = permChoiceBashAll
	}
	return []string{permChoiceYes, middle, permChoiceNo}
}

// PendingPermission is one permission prompt raised by the PermissionRequest hook and not yet answered.
type PendingPermission struct {
	PermId    string
	BlockId   string
	ToolName  string
	ToolInput string
	// ToolKey matches the PostToolUse status of the same tool call, which proves it was answered elsewhere.
	ToolKey string
	Choices []string
	// Ts is the UnixMilli the request was raised; only a status at or after it can retire it.
	Ts int64
}

// AllowOnceChoice is the option that allows this one call and no more. A plan's first option is auto mode, which
// gives the agent more freedom than the plan asks for.
func (p PendingPermission) AllowOnceChoice() int {
	return max(0, slices.Index(p.Choices, permChoicePlanManual))
}

// RejectChoice is the option that refuses the call, always the last.
func (p PendingPermission) RejectChoice() int {
	return len(p.Choices) - 1
}

// PermissionAnswer is the last answer Arc typed into a block's permission prompt. The agent reports nothing until the
// allowed call ends, and nothing at all after a rejection, so its status alone keeps reading as waiting.
type PermissionAnswer struct {
	Ts       int64 // UnixMilli, 0 for none
	Rejected bool
}

// PermissionRegistry holds a FIFO queue of pending permission requests per block oref: parallel subagents
// can raise prompts at once, and the TUI answers them in turn.
type PermissionRegistry struct {
	lock    sync.Mutex
	pending map[string][]PendingPermission
	answers map[string]PermissionAnswer
}

func MakePermissionRegistry() *PermissionRegistry {
	return &PermissionRegistry{pending: make(map[string][]PendingPermission), answers: make(map[string]PermissionAnswer)}
}

// GlobalPermissions is the process-wide instance used by the wsh server handlers.
var GlobalPermissions = MakePermissionRegistry()

func (r *PermissionRegistry) Raise(oref string, p PendingPermission) {
	r.lock.Lock()
	defer r.lock.Unlock()
	r.pending[oref] = append(r.pending[oref], p)
}

// List returns a copy of the queue for oref, oldest first.
func (r *PermissionRegistry) List(oref string) []PendingPermission {
	r.lock.Lock()
	defer r.lock.Unlock()
	return slices.Clone(r.pending[oref])
}

// All returns a copy of every block's queue, keyed by oref, each oldest first.
func (r *PermissionRegistry) All() map[string][]PendingPermission {
	r.lock.Lock()
	defer r.lock.Unlock()
	all := make(map[string][]PendingPermission, len(r.pending))
	for oref, queue := range r.pending {
		all[oref] = slices.Clone(queue)
	}
	return all
}

// LastAnswer is the last answer Arc typed for oref, zero when there is none.
func (r *PermissionRegistry) LastAnswer(oref string) PermissionAnswer {
	r.lock.Lock()
	defer r.lock.Unlock()
	return r.answers[oref]
}

func (r *PermissionRegistry) forgetAnswer(oref string) {
	r.lock.Lock()
	defer r.lock.Unlock()
	delete(r.answers, oref)
}

// RetireKey removes the requests for oref whose tool call ran (its PostToolUse carried toolKey) at or
// after they were raised, and returns them.
func (r *PermissionRegistry) RetireKey(oref, toolKey string, ts int64) []PendingPermission {
	if toolKey == "" {
		return nil
	}
	return r.retire(oref, func(p PendingPermission) bool { return p.ToolKey == toolKey && p.Ts <= ts })
}

// RetireUpTo removes every request for oref raised at or before ts, and returns them: the agent moved on
// to a new prompt, a stop or a new session, so no earlier prompt is still on screen.
func (r *PermissionRegistry) RetireUpTo(oref string, ts int64) []PendingPermission {
	return r.retire(oref, func(p PendingPermission) bool { return p.Ts <= ts })
}

func (r *PermissionRegistry) retire(oref string, match func(PendingPermission) bool) []PendingPermission {
	r.lock.Lock()
	defer r.lock.Unlock()
	var retired, kept []PendingPermission
	for _, p := range r.pending[oref] {
		if match(p) {
			retired = append(retired, p)
		} else {
			kept = append(kept, p)
		}
	}
	r.setLocked(oref, kept)
	return retired
}

func (r *PermissionRegistry) setLocked(oref string, queue []PendingPermission) {
	if len(queue) == 0 {
		delete(r.pending, oref)
		return
	}
	r.pending[oref] = queue
}

// claim removes and returns the request permid when it is the only one waiting on oref and choice is one of
// its options. Every refusal leaves the queue as it was.
func (r *PermissionRegistry) claim(oref, permid string, choice int) (PendingPermission, error) {
	r.lock.Lock()
	defer r.lock.Unlock()
	queue := r.pending[oref]
	idx := slices.IndexFunc(queue, func(p PendingPermission) bool { return p.PermId == permid })
	if idx < 0 {
		return PendingPermission{}, fmt.Errorf("%w for %s (%s)", ErrNoPendingPermission, oref, permid)
	}
	if len(queue) > 1 {
		return PendingPermission{}, fmt.Errorf("%w for %s (%d)", ErrPermissionQueued, oref, len(queue))
	}
	p := queue[0]
	if choice < 0 || choice >= len(p.Choices) {
		return PendingPermission{}, fmt.Errorf("choice %d out of range: the prompt has %d options", choice, len(p.Choices))
	}
	delete(r.pending, oref)
	// with the removal, so no reader finds the prompt neither waiting nor answered
	r.answers[oref] = PermissionAnswer{Ts: time.Now().UnixMilli(), Rejected: choice == p.RejectChoice()}
	return p, nil
}

// DeliverPermission answers the request permid on oref by typing its 0-based choice into Claude's prompt,
// one key per write with KeystrokeDelay between each. The request is claimed before the first key, so
// concurrent deliveries type once; a mid-inject failure leaves it dropped, since a partial prefix was
// typed and a retry would double-send (injectAnswer's rule). A delivered answer clears the desk's permission band.
func DeliverPermission(oref, permid string, choice int) error {
	p, err := GlobalPermissions.claim(oref, permid, choice)
	if err != nil {
		return err
	}
	keys := singleSelectKeys(choice)
	// the prompt can show options the hook does not report (Bash adds "switch to auto mode" before No), so No
	// is typed as Escape, which rejects at any option count, never by its position
	if choice == p.RejectChoice() {
		keys = [][]byte{escape}
	}
	for i, k := range keys {
		if i > 0 {
			time.Sleep(KeystrokeDelay)
		}
		if err := sendInput(p.BlockId, k); err != nil {
			GlobalPermissions.forgetAnswer(oref)
			return fmt.Errorf("typing permission choice into %s: %w", oref, err)
		}
	}
	PublishPermission(baseds.AgentPermissionData{ORef: oref, PermId: permid, Cleared: true})
	return nil
}

// PublishPermission is not persisted: a queue per block does not replay from the last events, so a reloaded
// frontend reads the open requests from AgentPermissionListCommand instead.
func PublishPermission(data baseds.AgentPermissionData) {
	wps.Broker.Publish(wps.WaveEvent{
		Event:  wps.Event_AgentPermission,
		Scopes: []string{data.ORef},
		Data:   data,
	})
}
