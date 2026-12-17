// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package agentworker

import (
	"context"
	"fmt"

	"github.com/wavetermdev/waveterm/pkg/agentsessions"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/jobs"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wcore"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

func init() {
	wcore.AgentTabCloseHook = onTabClose
}

// goneParents holds, under lifeMu, the tabs whose close has begun. The hook runs before the tab leaves the store, so
// a settle in between still finds the tab, with its process ended, and would hold the notice for it.
var goneParents = map[string]bool{}

// ConductorTabClosed, when set (by pkg/conductor, which imports this package), hears a tab about to close while it
// still holds its meta. Called outside lifeMu.
var ConductorTabClosed func(ctx context.Context, tabId string)

// onTabClose leaves the workers of a closing tab without their parent: each one idle with its notice owed or held owes
// it to its initiative or raises its answer as an orphan, and stops; one mid-turn does when its turn settles. A job line
// waiting on the tab's prompt is routed again, past it. The conductor's close is heard first, so a notice its workers then
// owe finds the initiative as the close leaves it. The tab's owned jobs stop with it.
func onTabClose(ctx context.Context, tabId string) {
	jobs.StopOwned(ctx, tabId)
	markClosing(tabId)
	if ConductorTabClosed != nil {
		ConductorTabClosed(ctx, tabId)
	}
	rerouteWaitingLines(ctx, orphanChildren(ctx, tabId))
}

func markClosing(tabId string) {
	lifeMu.Lock()
	defer lifeMu.Unlock()
	goneParents[tabId] = true
}

// TabClosing reports a tab whose close has begun: until it ends the tab is still in the store.
func TabClosing(tabId string) bool {
	lifeMu.Lock()
	defer lifeMu.Unlock()
	return goneParents[tabId]
}

// AdoptWorkers moves each conductor's worker whose parent's tab is gone under the tab parentFor names for it, "" to leave
// it, and publishes the moved tabs. parentFor is called under lifeMu.
func AdoptWorkers(ctx context.Context, parentFor func(worker *waveobj.Tab) string) {
	lifeMu.Lock()
	defer lifeMu.Unlock()
	ctx, flush := jarvis.CollectUpdates(ctx)
	defer flush()
	for _, worker := range strandedWorkers(ctx) {
		parentId := parentFor(worker)
		if parent, _ := loadTab(ctx, parentId); parentGone(parent, parentId) {
			continue
		}
		oref := waveobj.MakeORef(waveobj.OType_Tab, worker.OID)
		moved := waveobj.MetaMapType{MetaParentTab: parentId, metaAdoptedTs: now().UnixMilli()}
		if _, err := wstore.UpdateObjectMeta(ctx, oref, moved, false); err != nil {
			logErr("moving worker %s under conductor %s: %v", worker.OID, parentId, err)
		}
	}
}

// strandedWorkers are the workers stamped with an initiative whose parent's tab is not in the store. Found by query, as
// childTabs.
func strandedWorkers(ctx context.Context) []*waveobj.Tab {
	parent := fmt.Sprintf(`json_extract(w.data, '$.meta."%s"')`, MetaParentTab)
	query := fmt.Sprintf(`SELECT w.oid FROM db_tab w WHERE json_extract(w.data, '$.meta."%s"') IS NOT NULL
		AND %s IS NOT NULL AND NOT EXISTS (SELECT 1 FROM db_tab p WHERE p.oid = %s)`, MetaWorkerInitiative, parent, parent)
	ids, err := wstore.WithReadTxRtn(ctx, func(tx *wstore.TxWrap) ([]string, error) {
		var ids []string
		tx.Select(&ids, query)
		return ids, tx.Err
	})
	if err != nil {
		logErr("finding the workers whose conductor's tab is gone: %v", err)
		return nil
	}
	return loadWorkerTabs(ctx, ids)
}

// orphanChildren settles the workers of a closing tab, and returns the job lines that waited on its prompt.
func orphanChildren(ctx context.Context, tabId string) (waiting []string) {
	lifeMu.Lock()
	defer lifeMu.Unlock()
	for _, child := range childTabs(ctx, tabId) {
		orphanLocked(ctx, child)
	}
	return takeWaitingLinesLocked(tabId)
}

func orphanLocked(ctx context.Context, tab *waveobj.Tab) {
	blockId := tab.BlockIds[0]
	block, err := wstore.DBGet[*waveobj.Block](ctx, blockId)
	if err != nil || block == nil {
		logErr("loading orphaned worker block %s: %v", blockId, err)
		return
	}
	if block.Meta.GetBool(MetaNoticeHeld, false) {
		if err := setBlockMeta(ctx, blockId, MetaNoticeHeld, false); err != nil {
			logErr("clearing the held notice of orphaned worker %s: %v", tab.OID, err)
			return
		}
		owed := handHeldLocked(ctx, tab, block, func(notice noticeText) bool { return oweInitiativeLocked(ctx, tab, block, notice) })
		if !owed {
			raiseOrphan(ctx, tab, block)
		}
		// one running a turn the user typed keeps running under the user-turn rule
		if idleAndStoppable(tab, block) {
			if err := stopLocked(ctx, tab.OID, false); err != nil {
				logErr("stopping orphaned worker %s: %v", tab.OID, err)
			}
		}
		return
	}
	if !block.Meta.GetBool(MetaNoticeOwed, false) || turnUnsettled(tab.OID, blockId) {
		return
	}
	settleLocked(ctx, tab, blockId)
}

// settleParentlessLocked settles a worker whose parent's tab is gone, its owed notice cleared: its initiative owes the
// notice to its next conductor, or with none to take it the worker is raised as an orphan.
func settleParentlessLocked(ctx context.Context, tab *waveobj.Tab, block *waveobj.Block, exited bool) {
	if oweInitiativeLocked(ctx, tab, block, workerNotice(exited)) {
		endedLocked(ctx, tab, block, endOutcome(exited))
		return
	}
	raiseOrphan(ctx, tab, block)
}

// turnUnsettled reports whether the worker's turn is still to settle, which tells of it then.
func turnUnsettled(tabId, blockId string) bool {
	if _, open := openTurns[blockId]; open {
		return true
	}
	if _, ended := endedTurns[blockId]; ended {
		return true
	}
	if !shellRunning(blockId) {
		return false
	}
	st := orchestrate.LatestAgentStatus(blockId, tabId)
	// a launch's or a compaction's SessionStart idle comes before the turn's end, as in turnEnded
	return st.State != baseds.AgentState_Idle || st.Hook == baseds.AgentHook_SessionStart
}

// idleAndStoppable reports whether a worker runs, is idle and has no background task a stop would kill.
func idleAndStoppable(tab *waveobj.Tab, block *waveobj.Block) bool {
	return shellRunning(block.OID) && orchestrate.LatestAgentStatus(block.OID, tab.OID).State == baseds.AgentState_Idle &&
		!backgroundTasksRunning(tab, block)
}

// settleStoppedParentless settles a stopped worker that owes its notice to a parent whose tab is gone: with no process no
// turn end will. One whose parent remains keeps its notice owed for its next resume.
func settleStoppedParentless(ctx context.Context, tab *waveobj.Tab, block *waveobj.Block) {
	lifeMu.Lock()
	defer lifeMu.Unlock()
	parentId := ParentOf(tab)
	if parentTab, _ := loadTab(ctx, parentId); !parentGone(parentTab, parentId) {
		return
	}
	if err := SetNoticeOwed(ctx, block.OID, false); err != nil {
		logErr("clearing the owed notice of worker %s, whose parent is gone: %v", tab.OID, err)
		return
	}
	settleParentlessLocked(ctx, tab, block, true)
}

// raiseOrphan marks the worker's tab with its answer's first line, which the attention list shows until it is
// acknowledged, and tells a conductor's worker ended orphaned.
func raiseOrphan(ctx context.Context, tab *waveobj.Tab, block *waveobj.Block) {
	meta := waveobj.MetaMapType{
		jarvis.MetaWorkerOrphaned:     now().UnixMilli(),
		jarvis.MetaWorkerOrphanAnswer: jarvis.OrphanAnswerLine(turnAnswer(tab, block)),
	}
	if _, err := wstore.UpdateObjectMeta(ctx, waveobj.MakeORef(waveobj.OType_Tab, tab.OID), meta, false); err != nil {
		logErr("marking orphaned worker %s: %v", tab.OID, err)
	}
	endedLocked(ctx, tab, block, jarvis.WorkerEnd_Orphaned)
}

// turnAnswer is the answer the worker's latest turn wrote, "" when it wrote none or its transcript is unknown. The
// read is whole-file, so the orphan mark keeps it for the attention list, which the cockpit polls. One written before
// the worker's latest turn opened is an earlier turn's, so that turn wrote none. With no turn known (none ended
// since Arc started, as at boot) the turn opened at the transcript's last prompt.
func turnAnswer(tab *waveobj.Tab, block *waveobj.Block) string {
	transcript := block.Meta.GetString(waveobj.MetaKey_AgentTranscriptPath, "")
	if transcript == "" {
		return ""
	}
	harness := tab.Meta.GetString(metaTabHarness, "")
	text, ts := agentsessions.LastAnswer(transcript, harness)
	opened, known := lastTurns[block.OID]
	if !known {
		opened = agentsessions.LastPromptTs(transcript, harness)
	}
	if ts < opened {
		return ""
	}
	return text
}

// parentGone reports whether a worker's parent tab is closed or closing.
func parentGone(parentTab *waveobj.Tab, parentId string) bool {
	return parentTab == nil || goneParents[parentId]
}
