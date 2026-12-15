// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

// Package agentworker runs workers an agent starts with `wsh agents start`: ordinary agent tabs nested under their
// parent's tab, which stop after a turn and resume on a message.
package agentworker

import (
	"context"
	"fmt"
	"os"
	"strings"
	"time"

	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/memgate"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/util/jobobject"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// A worker's state lives in meta, so no waveobj type is added. The frontend reads MetaParentTab as a literal.
const (
	// MetaParentTab is tab meta: the parent's tab id. Only a worker's tab has it.
	MetaParentTab = "agent:parenttab"
	// MetaSessionId is block meta: the session its launch named, which a resume names again.
	MetaSessionId = "agent:sessionid"
	// MetaNoticeOwed is block meta: the running or last turn was the parent's and is not yet noticed.
	MetaNoticeOwed = "agent:noticeowed"
	// MetaNoticeHeld is block meta: the notice is due but the parent had no process to receive it.
	MetaNoticeHeld = "agent:noticeheld"
)

const (
	metaTabHarness = "session:agent"
	// dbTimeout bounds one store read or write made outside a caller's context.
	dbTimeout = 10 * time.Second
)

// ParentOf is the tab id of tab's parent, "" for a tab that is not a worker.
func ParentOf(tab *waveobj.Tab) string {
	if tab == nil {
		return ""
	}
	return tab.Meta.GetString(MetaParentTab, "")
}

// SetNoticeOwed records whether the block's latest turn is the parent's and still unnoticed.
func SetNoticeOwed(ctx context.Context, blockId string, owed bool) error {
	oref := waveobj.MakeORef(waveobj.OType_Block, blockId)
	_, err := wstore.UpdateObjectMeta(ctx, oref, waveobj.MetaMapType{MetaNoticeOwed: owed}, false)
	return err
}

// GateRefusal is a start the gate refused: the resource that was short (memgate.ResourceCPU or ResourceMemory) and
// what was asked for, so a caller can ask the gate again later.
type GateRefusal struct {
	Resource string
	Key      memgate.Key
	text     string
}

func (r *GateRefusal) Error() string { return r.text }

// StartKey is what the gate sizes a session started in cwd as role on.
func StartKey(cwd, role string) memgate.Key {
	return memgate.Key{Project: orchestrate.MemProjectKey(cwd), Role: role}
}

// Admit asks the gate for a session started in cwd as role (memgate.RoleWorker for an agent's worker,
// memgate.RoleLead for a lead, which is never refused on cores), without waiting: a refusal is a *GateRefusal that names the
// short resource (memory, or cpu when only cores are short), how much of it is free, what the session needs and, for
// memory, who holds it or, for cpu, how much is used outside Arc's agents and runs, and leaves no claim. It is sized on the same learned peaks and cores as a run's session of
// that role in the same project, and the loop may pause it.
func Admit(cwd, tabId, role string) (*memgate.Claim, error) {
	return admit(cwd, memgate.Tag{Role: role, TabId: tabId})
}

// AdmitRun is Admit for a run's first session, tagged with runId so the gate's events about it (a pause, its resume)
// reach the run's log. A refusal marks nothing held: the caller does not create the run.
func AdmitRun(cwd, runId, role string) (*memgate.Claim, error) {
	return admit(cwd, memgate.Tag{RunId: runId, Role: role})
}

func admit(cwd string, tag memgate.Tag) (*memgate.Claim, error) {
	key := StartKey(cwd, tag.Role)
	claim, why := memgate.TryAdmitOnce(memgate.Request{Key: key, Tag: tag})
	if why != nil {
		return nil, &GateRefusal{Resource: why.Resource, Key: key, text: shortText(why, tag.Role)}
	}
	return claim, nil
}

func shortText(s *memgate.Shortfall, role string) string {
	if s.Resource == memgate.ResourceCPU {
		// the holders are listed by memory, so naming them would blame sessions that may use no cpu
		need := strings.TrimSuffix(needFigure(float64(s.NeedMillicores)/1000), ".0")
		return fmt.Sprintf("cpu is busy: %.1f of %d cores free (%.1f used outside Arc's agents and runs), the %s needs %s",
			float64(s.FreeMillicores)/1000, s.Cores, float64(s.OutsideMillicores)/1000, role, need)
	}
	short := fmt.Sprintf("memory is short: %s free, the %s needs %s GB", gigabytes(s.Free), role, needFigure(float64(s.Need)/(1<<30)))
	if len(s.Holders) == 0 {
		return short
	}
	holders := make([]string, len(s.Holders))
	for i, h := range s.Holders {
		holders[i] = fmt.Sprintf("%s (%s)", holderName(h.Tag), gigabytes(h.Use))
	}
	return fmt.Sprintf("%s; held by %s", short, strings.Join(holders, ", "))
}

// needFigure words a need to one decimal, never as 0.0 when there is one: a refusal that needs nothing reads as a bug.
func needFigure(n float64) string {
	s := fmt.Sprintf("%.1f", n)
	if s == "0.0" && n > 0 {
		return "under 0.1"
	}
	return s
}

func holderName(t memgate.Tag) string {
	if t.RunId != "" && t.TaskId != "" {
		return fmt.Sprintf("run %s task %s", t.RunId, t.TaskId)
	}
	if t.RunId != "" {
		return fmt.Sprintf("run %s %s", t.RunId, t.Role)
	}
	if t.TabId != "" {
		return fmt.Sprintf("%s %s", t.Role, t.TabId)
	}
	return t.Role
}

// gigabytes words n for a refusal. free reads as unlimited when the gate cannot read memory, which never refuses.
func gigabytes(n uint64) string {
	return fmt.Sprintf("%.1f GB", float64(n)/(1<<30))
}

// Bind ties the claim to the block's job, so the loop follows its use and releases it at the job's close. The claim
// learns when the worker's prompt cache expires, so a pause ends before then.
func Bind(c *memgate.Claim, blockId string) {
	if c == nil || blockId == "" {
		return
	}
	c.SetCacheExpiry(func() (time.Time, bool) { return blockCacheExpiry(blockId) })
	c.Bind(jobobject.Owner{Kind: jobobject.OwnerKind_Block, Id: blockId})
}

// blockCacheExpiry is the block's last transcript write plus the prompt cache's lifetime. False while the block has
// reported no transcript or none is written, so the gate does not pause a worker whose cache it cannot place.
func blockCacheExpiry(blockId string) (time.Time, bool) {
	ctx, cancel := context.WithTimeout(context.Background(), dbTimeout)
	defer cancel()
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	if err != nil || block == nil {
		return time.Time{}, false
	}
	written, ok := lastTranscriptWrite(block)
	if !ok {
		return time.Time{}, false
	}
	return written.Add(orchestrate.WorkerCacheTTL), true
}

// lastTranscriptWrite is when the block's agent last wrote its transcript. False while the block has reported no
// transcript or none is written.
func lastTranscriptWrite(block *waveobj.Block) (time.Time, bool) {
	path := block.Meta.GetString(waveobj.MetaKey_AgentTranscriptPath, "")
	if path == "" {
		return time.Time{}, false
	}
	info, err := os.Stat(path)
	if err != nil {
		return time.Time{}, false
	}
	return info.ModTime(), true
}

// PublishStopped publishes the block's agent idle as of its transcript's last write, for a stopped agent whose status
// events a restart lost.
func PublishStopped(ctx context.Context, block *waveobj.Block) error {
	idleAt, ok := lastTranscriptWrite(block)
	if !ok {
		// it never wrote a transcript, so nothing says when it stopped
		idleAt = time.Now()
	}
	return PublishStatus(ctx, block.OID, baseds.AgentState_Idle, idleAt)
}

// PublishStatus publishes the retained agent:status the roster keys off, as of at, with the block's harness (its tab's
// session:agent), cwd and transcript path as stored. A stopped worker publishes idle so the roster still lists it; a
// working one marks a turn start.
func PublishStatus(ctx context.Context, blockId, state string, at time.Time) error {
	block, err := wstore.DBMustGet[*waveobj.Block](ctx, blockId)
	if err != nil {
		return fmt.Errorf("loading worker block %s: %w", blockId, err)
	}
	tabId, err := wstore.DBFindTabForBlockId(ctx, blockId)
	if err != nil {
		return fmt.Errorf("finding the tab of block %s: %w", blockId, err)
	}
	tab, err := wstore.DBMustGet[*waveobj.Tab](ctx, tabId)
	if err != nil {
		return fmt.Errorf("loading worker tab %s: %w", tabId, err)
	}
	ev := blockcontroller.AgentStatusEvent(blockId, state, tab.Meta.GetString(metaTabHarness, ""), at.UnixMilli())
	data := ev.Data.(baseds.AgentStatusData)
	data.Cwd = block.Meta.GetString(waveobj.MetaKey_CmdCwd, "")
	data.TranscriptPath = block.Meta.GetString(waveobj.MetaKey_AgentTranscriptPath, "")
	if state == baseds.AgentState_Working {
		// its working callers publish as their prompt is sent, so the turn's timer counts from now, not from the
		// transcript's last message
		data.Hook = baseds.AgentHook_UserPromptSubmit
	}
	ev.Data = data
	wps.Broker.Publish(ev)
	return nil
}
