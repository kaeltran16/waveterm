// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: assemble the cockpit-wide "needs you" list — stopped runs, blocked dags, held lands and autonomous initiatives' gates, Gatekeeper escalations,
// blocked workers and agents at a prompt, unverified runs, orphaned agent workers and blocked chunks, in that order, oldest first within each kind. This is the single
// definition; the frontend derivations it replaces (railneeds.ts / channelneeds.ts) were deleted, because a
// snapshot of every channel's runs is not live and could never see an item outside the active channel.

package jarvis

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"maps"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// controllerStatusFn reads a block's live controller status (nil when no controller exists). A var for tests.
var controllerStatusFn = blockcontroller.GetBlockControllerRuntimeStatus

const (
	AttentionEscalation = "escalation"
	AttentionAsk        = "ask"
	// dag items: statuses mirror orchestrate.DagStatus_* but are spelled here because jarvis is the
	// engine's client (orchestrate imports jarvis for run status — importing it back would cycle).
	AttentionDagBlocked = "dag-blocked"
	// a run whose own agent, its lead or a quick run's worker, stopped with nothing bringing it back
	AttentionRunStopped = "run-stopped"
	// run outcome items: a finished run's branch that could not be merged back, and a finished run whose result
	// was not fully verified, which the human acknowledges once read.
	AttentionRunLandHeld   = "run-land-held"
	AttentionRunUnverified = "run-unverified"
	// a workflow scan whose agent waits on the owner's picks
	AttentionWorkflowScan = "workflow-scan"
	// an agent-started worker whose parent's tab closed before its answer was delivered, acknowledged once read
	AttentionWorkerOrphan = "worker-orphan"
)

// The orphan mark is tab meta on the worker, which pkg/agentworker writes and the frontend's Acknowledge clears.
const (
	// MetaWorkerOrphaned is when the mark was raised, in UnixMilli.
	MetaWorkerOrphaned = "agent:orphaned"
	// MetaWorkerOrphanAnswer is the first line of the worker's answer, "" when its turn wrote none.
	MetaWorkerOrphanAnswer = "agent:orphananswer"
)

// mirrors orchestrate.TaskState_*, spelled here for the same reason as the dag statuses above.
const (
	taskStateDone          = "done"
	taskStateSkipped       = "skipped"
	taskStateFailed        = "failed"
	taskStateStalled       = "stalled"
	taskStatePending       = "pending"
	taskStateReviewFailed  = "review-failed"
	taskStateBlockedMerge  = "blocked-merge"
	taskStateVerifyFailed  = "verify-failed"
	maxConsecutiveFailures = 3 // mirrors orchestrate.MaxConsecutiveFailures
)

// failureWords is a failure kind a person reads in other words than its own. Keys mirror orchestrate.FailureKind*;
// "unknown" is how a killed worker was stored before it had a kind of its own.
var failureWords = map[string]string{
	"worker-exit-unreported": "its process exited",
	"unknown":                "its process exited",
}

// leadDownWords are the lifecycle events' own titles for a lead that stopped, by RunLeadDown.State. Mirrors
// runstopped.ts, where a state it does not know reads as an exit too.
var leadDownWords = map[string]string{
	"exited":     "lead exited",
	"silent":     "lead not responding",
	"notstarted": "lead failed to start",
}

// docReviewTitles is the review dialog's title for an ask, by its header in lower case: DOC_REVIEW_COPY in
// frontend/app/view/agents/docreview.ts.
var docReviewTitles = map[string]string{
	"plan review":   "The plan review failed twice. Proceed as the lead proposes?",
	"plan approval": "Approve this plan?",
}

// AttentionChannel is one channel's contribution: its identity plus the rows the builder reads.
type AttentionChannel struct {
	OID      string
	Name     string
	Runs     []*waveobj.Run
	Messages []*waveobj.ChannelMessage
}

// AttentionInput is everything BuildAttention needs, already fetched. The three ask maps are all keyed
// by the asking agent's BLOCK oref (the pending-ask registry's key), hold each waiting agent's block too,
// and are produced by GatherAttention:
//   - AskChannel:    block oref -> owning channel oid ("" or missing = a standalone agent)
//   - AskWorker:     block oref -> worker display name
//   - AskWorkerORef: block oref -> the worker's TAB oref, used to find its owning run phase
type AttentionInput struct {
	Channels      []AttentionChannel
	PendingAsks   map[string]agentask.PendingAsk
	AskChannel    map[string]string
	AskWorker     map[string]string
	AskWorkerORef map[string]string
	Agents        []AttentionAgent              // agents at a prompt with no ask
	Dags          []*waveobj.TaskGroup          // engine-owned task DAGs (awaiting-review/blocked surface items)
	DagEvents     map[string][]waveobj.RunEvent // dag id -> its run's forwards and restarts, for a blocked dag with a failed task
	OrphanTabs    []*waveobj.Tab                // worker tabs carrying the orphan mark
	Initiatives   []AttentionInitiative         // autonomous initiatives, for their gate cards, and ones with a blocked chunk
	NowMs         int64                         // the clock the cards' ages read; 0 = the wall clock
}

// runForWorker finds the run whose phases claim this worker tab oref.
func runForWorker(runs []*waveobj.Run, workerORef string) *waveobj.Run {
	if workerORef == "" {
		return nil
	}
	for _, r := range runs {
		for _, p := range r.Phases {
			for _, wo := range p.WorkerOrefs {
				if wo == workerORef {
					return r
				}
			}
		}
	}
	return nil
}

func runID(run *waveobj.Run) string {
	if run == nil {
		return ""
	}
	return run.ID
}

// findRun locates a run by id across every channel in the input: a dag names its owning run id but not
// which channel holds the row for it.
func findRun(channels []AttentionChannel, id string) *waveobj.Run {
	if id == "" {
		return nil
	}
	for _, ch := range channels {
		for _, r := range ch.Runs {
			if r.ID == id {
				return r
			}
		}
	}
	return nil
}

// attribution is the initiative a waiting thing belongs to, read off the owning run's EffortRef. Both
// halves or neither: a chunk label with no effort oid names something the Brief cannot resolve, and the
// oid is what the frontend joins the title from, so the pair travels together.
func attribution(run *waveobj.Run) (effortOID string, chunkLabel string) {
	if run == nil || run.EffortRef == nil || run.EffortRef.EffortOID == "" {
		return "", ""
	}
	return run.EffortRef.EffortOID, run.EffortRef.ChunkLabel
}

// doneTasks counts the group's finished tasks. Skipped counts as finished — the human decided it, and a
// denominator that kept counting it would report the group as less complete than it is.
func doneTasks(g *waveobj.TaskGroup) int {
	n := 0
	for _, t := range g.Tasks {
		if t.State == taskStateDone || t.State == taskStateSkipped {
			n++
		}
	}
	return n
}

// firstLine is the first line of a multi-line message, for a row that carries one short sentence.
func firstLine(s string) string {
	if i := strings.IndexByte(s, '\n'); i >= 0 {
		return s[:i]
	}
	return s
}

// attentionSourceMaxLen bounds a row's source line. A run's goal can be kilobytes; the row's text is the
// question that needs deciding, and a whole goal in front of it pushes it out of view.
const attentionSourceMaxLen = 80

// goalHeadline is the first line of a goal, cut to attentionSourceMaxLen runes, for a row that names its run.
func goalHeadline(goal string) string {
	line := strings.TrimSpace(firstLine(strings.TrimSpace(goal)))
	if r := []rune(line); len(r) > attentionSourceMaxLen {
		return string(r[:attentionSourceMaxLen-1]) + "…"
	}
	return line
}

// runSource names a run on a row: its plan's title, else its goal's headline.
func runSource(run *waveobj.Run) string {
	if run.Title != "" {
		return goalHeadline(run.Title)
	}
	return goalHeadline(run.Goal)
}

// blockedTask is the task of tasks a blocked group is stopped on, and whether retrying it is the action: a
// failed review is judged, and a merge git refused or a failed Verify is resolved by hand, so only a failed
// task is retryable.
func blockedTask(tasks []waveobj.TaskNode) (string, bool) {
	for _, t := range tasks {
		if t.State == taskStateReviewFailed {
			return t.ID, false
		}
	}
	for _, t := range tasks {
		if t.State == taskStateBlockedMerge || t.State == taskStateVerifyFailed {
			return t.ID, false
		}
	}
	for _, t := range tasks {
		if t.State == "failed" {
			return t.ID, true
		}
	}
	return "", false
}

// fixTree names where a blocked merge is fixed: the owner's landing tree, which is not where a human
// looks by default, or else the checkout.
func fixTree(owner *waveobj.Run) string {
	if owner != nil && owner.LandPath != "" {
		return owner.LandPath
	}
	return "the project checkout"
}

// forwardable reports a task in a state whose failure `dag forward` hands to the human.
func forwardable(t waveobj.TaskNode) bool {
	switch t.State {
	case taskStateFailed, taskStateStalled, taskStateBlockedMerge, taskStateVerifyFailed, taskStateReviewFailed:
		return true
	}
	return false
}

// forwardedTasks is g's tasks whose open failure the lead handed to the human. events are the dag's run's, as
// AttentionInput.DagEvents has them.
func forwardedTasks(g *waveobj.TaskGroup, events []waveobj.RunEvent) []waveobj.TaskNode {
	var out []waveobj.TaskNode
	for i := range g.Tasks {
		if ForwardedFailureTs(&g.Tasks[i], events) > 0 {
			out = append(out, g.Tasks[i])
		}
	}
	return out
}

// forwardedFailureRestarts are the rows that start a new attempt at a task or record a new failure of it: a
// forward older than any of them handed over a failure that is no longer the task's open one.
var forwardedFailureRestarts = []string{
	waveobj.RunEventKindTaskSpawned,
	waveobj.RunEventKindTaskRetried,
	waveobj.RunEventKindTaskMergeStarted,
	waveobj.RunEventKindTaskFailed,
	waveobj.RunEventKindTaskVerifyFailed,
	waveobj.RunEventKindTaskReviewFailed,
}

// forwardedFailureKinds is every row ForwardedFailureTs reads.
var forwardedFailureKinds = append([]string{waveobj.RunEventKindTaskForwarded}, forwardedFailureRestarts...)

// ForwardedFailureTs is when the lead handed t's open failure to the human: the newest task-forwarded row for t
// with no askid (a forwarded question is the ask's, not the failure's), when it is newer than every row that
// restarts or fails t again and t is still in a state a forward hands over. 0 while the lead holds the failure.
func ForwardedFailureTs(t *waveobj.TaskNode, retained []waveobj.RunEvent) int64 {
	if !forwardable(*t) {
		return 0
	}
	var forwardTs, restartTs int64
	for _, ev := range retained {
		if !slices.Contains(forwardedFailureKinds, ev.Kind) {
			continue
		}
		var detail struct {
			TaskID string `json:"taskid"`
			AskID  string `json:"askid"`
		}
		if json.Unmarshal(ev.Detail, &detail) != nil || detail.TaskID != t.ID {
			continue
		}
		switch {
		case ev.Kind != waveobj.RunEventKindTaskForwarded:
			restartTs = max(restartTs, ev.Ts)
		case detail.AskID == "":
			forwardTs = max(forwardTs, ev.Ts)
		}
	}
	if forwardTs > restartTs {
		return forwardTs
	}
	return 0
}

// dagBlockedReason says what holds a blocked dag, in the order the engine's digest (buildNext) ranks the
// human's actions: a failed review, a merge, a failed Verify, then failed tasks. At the failure limit the
// count wins over a failed task, because it explains why dispatch stopped. Anything else names each task
// that is not finished or waiting, since the count read "0 consecutive failures" for a state it did not
// cover. tasks are the ones it may name: all of g's, or the forwarded ones when the lead handed some over.
// leadHas says the lead is on it: it was woken for each of these, so the text gives no hand commands.
func dagBlockedReason(g *waveobj.TaskGroup, tasks []waveobj.TaskNode, owner *waveobj.Run, leadHas bool) (text, why string) {
	done := fmt.Sprintf("%d of %d tasks done.", doneTasks(g), len(g.Tasks))
	name := func(t waveobj.TaskNode) string {
		if t.Label != "" {
			return t.Label
		}
		return t.ID
	}
	for _, t := range tasks {
		if t.State != taskStateReviewFailed {
			continue
		}
		text = fmt.Sprintf("Review of %s failed", name(t))
		if note := firstLine(t.ReviewNote); note != "" {
			text += ": " + note
		}
		if leadHas {
			return text, done + " The lead was woken for it and judges it."
		}
		return text, fmt.Sprintf("%s The lead was woken to judge it: approve it as it is with `wsh jarvis dag approve %s`, send it back with `wsh jarvis dag sendback %s \"<guidance>\"`, or retry or skip it.", done, t.ID, t.ID)
	}
	for _, t := range tasks {
		if t.State != taskStateBlockedMerge {
			continue
		}
		if t.MergeError != "" {
			text = fmt.Sprintf("Merge of %s was refused: %s", name(t), firstLine(t.MergeError))
			if leadHas {
				return text, done + " The lead was woken for it and clears what git refused over."
			}
			return text, fmt.Sprintf("%s Clear what git refused over, then retry with `wsh jarvis dag merge %s --continue`.", done, t.ID)
		}
		text = fmt.Sprintf("Merge of %s is blocked by a conflict and needs resolving.", name(t))
		if leadHas {
			return text, fmt.Sprintf("%s The lead was woken for it and resolves it in %s.", done, fixTree(owner))
		}
		return text, fmt.Sprintf("%s Resolve the conflict in %s, `git add` it without committing, then run `wsh jarvis dag merge %s --continue`, which commits the squash.", done, fixTree(owner), t.ID)
	}
	for _, t := range tasks {
		if t.State != taskStateVerifyFailed {
			continue
		}
		text = fmt.Sprintf("Verify failed after %s merged.", name(t))
		if leadHas {
			return text, fmt.Sprintf("%s The lead was woken for it and fixes it in %s.", done, fixTree(owner))
		}
		return text, fmt.Sprintf("%s Commit a fix in %s, then re-run Verify with `wsh jarvis dag merge %s --continue`.", done, fixTree(owner), t.ID)
	}
	// mirrors orchestrate.FinalState_Failed; the lead gets the whole detail in its wake
	if g.Final != nil && g.Final.State == "failed" && g.Final.Killed {
		text = "A step of the final stage was killed before it finished: " + strings.TrimSuffix(firstLine(g.Final.Detail), ":")
		if leadHas {
			return text, done + " It judged nothing, so no fix round follows. The lead was woken for it and asks you when to run the stage again."
		}
		return text, fmt.Sprintf("%s It judged nothing, so no fix round follows: rerun the stage with `wsh runs rerun-final %s` once whatever killed it is gone.", done, g.RunID)
	}
	if g.Final != nil && g.Final.State == "failed" {
		text = "The final stage failed on the merged result: " + strings.TrimSuffix(firstLine(g.Final.Detail), ":")
		if leadHas {
			return text, done + " The lead was woken for it and fixes it in a fix round, or asks you when no round is left."
		}
		return text, done + " The lead fixes it in a fix round (`wsh jarvis dag submit --round`); after the last round the call is yours."
	}
	if g.Failures >= maxConsecutiveFailures {
		if leadHas {
			return fmt.Sprintf("%d consecutive failures.", g.Failures), done + " The lead was woken for each and decides what to retry or skip."
		}
		return fmt.Sprintf("%d consecutive failures — decide retry/skip.", g.Failures),
			done + " The group stays stopped until you retry or skip."
	}
	for _, t := range tasks {
		if t.State != "failed" {
			continue
		}
		text = name(t) + " failed"
		if words, ok := failureWords[t.LastFailureKind]; ok {
			text += ": " + words
		} else if t.LastFailureKind != "" {
			text += ": " + t.LastFailureKind
		}
		if leadHas {
			return text, done + " The lead was woken for it and decides whether to retry, skip or escalate it."
		}
		return text, fmt.Sprintf("%s Retry it with `wsh jarvis dag retry %s`, skip it, or escalate it to another model.", done, t.ID)
	}
	var held []string
	for _, t := range tasks {
		if t.State != taskStateDone && t.State != taskStateSkipped && t.State != taskStatePending {
			held = append(held, fmt.Sprintf("%s is %s", name(t), t.State))
		}
	}
	text = "The group is blocked."
	if len(held) > 0 {
		text = "The group is blocked: " + strings.Join(held, ", ")
	}
	if leadHas {
		return text, done + " The lead has it."
	}
	return text, done + " `wsh jarvis dag status` lists each task's actions."
}

func BuildAttention(in AttentionInput) []wshrpc.AttentionItem {
	if in.NowMs == 0 {
		in.NowMs = time.Now().UnixMilli()
	}
	var holds, escalations, asks, unverified []wshrpc.AttentionItem
	// ask orefs already represented by an escalation card — one waiting thing, one item.
	escalated := map[string]bool{}
	byOID := map[string]AttentionChannel{}
	for _, ch := range in.Channels {
		byOID[ch.OID] = ch
	}

	for _, ch := range in.Channels {
		for _, run := range ch.Runs {
			if IsBrainstormSession(run) {
				continue
			}
			if it, ok := runStoppedItem(ch, run, in.Dags); ok {
				holds = append(holds, it)
			}
			if it, ok := landHeldItem(ch, run); ok {
				holds = append(holds, it)
			}
			if it, ok := unverifiedItem(ch, run); ok {
				unverified = append(unverified, it)
			}
			if it, ok := workflowScanItem(ch, run); ok {
				asks = append(asks, it)
			}
		}

		for _, m := range ch.Messages {
			if m.Kind != "jarvis-escalation" || m.Data == "" {
				continue
			}
			var card JarvisCardData
			if err := json.Unmarshal([]byte(m.Data), &card); err != nil || card.AskORef == "" {
				continue
			}
			// The registry is authoritative: an escalation whose ask was answered (by Jarvis or the
			// human) had its registry entry claimed and dropped, so it is no longer waiting. The ask id
			// matters because the agent's next ask takes the same oref, and would revive this card.
			p, pending := in.PendingAsks[card.AskORef]
			if !pending || p.AskId != card.AskId {
				continue
			}
			text := card.Question
			if title := docReviewTitle(p.Questions); title != "" {
				text = title
			}
			escalated[card.AskORef] = true
			name := in.AskWorker[card.AskORef]
			if name == "" {
				name = "worker"
			}
			workerRun := runForWorker(ch.Runs, card.WorkerORef)
			escEffort, escChunk := attribution(workerRun)
			escalations = append(escalations, wshrpc.AttentionItem{
				Kind:         AttentionEscalation,
				Key:          "esc:" + m.ID,
				ChannelId:    ch.OID,
				ChannelName:  ch.Name,
				RunId:        runID(workerRun),
				Source:       name,
				Text:         text,
				Action:       "Decide",
				AskORef:      card.AskORef,
				WaitingSince: m.Ts,
				EffortOID:    escEffort,
				ChunkLabel:   escChunk,
				Why:          fmt.Sprintf("Jarvis escalated this instead of answering it; %s is paused until it is decided.", askerName(workerRun, "its ", name)),
			})
		}
	}

	// the runs whose own agent has a question open with the human. A task worker's question is its own run's.
	asking := map[string]bool{}
	for oref, p := range in.PendingAsks {
		if p.Owner != agentask.AskOwner_Lead {
			asking[runID(runForWorker(byOID[in.AskChannel[oref]].Runs, in.AskWorkerORef[oref]))] = true
		}
	}

	for _, g := range in.Dags {
		// the lead's question is what unblocks the dag: one waiting thing, one item
		if g.RunID != "" && asking[g.RunID] {
			continue
		}
		owner := findRun(in.Channels, g.RunID)
		// a run's end settles its blocked dag (orchestrate.endedRunSettles), but on the tick its completion pokes,
		// which lands after the run's own update: until then the dag is not the human's
		if owner != nil && (owner.Status == RunStatus_Done || owner.Status == RunStatus_Cancelled) {
			continue
		}
		// mirrors orchestrate.DagStatus_Blocked (see AttentionDagBlocked)
		if g.Status == "blocked" {
			blockedEffort, blockedChunk := attribution(owner)
			// every way a dag blocks wakes its lead, which has it until it stops or hands a failure over. A task it
			// handed over is the human's to decide, so the item names that one and not another the lead keeps.
			tasks := forwardedTasks(g, in.DagEvents[g.ID])
			leadHas := owner != nil && owner.LeadDown == nil && len(tasks) == 0
			if len(tasks) == 0 {
				tasks = g.Tasks
			}
			text, why := dagBlockedReason(g, tasks, owner, leadHas)
			taskID, retry := blockedTask(tasks)
			holds = append(holds, wshrpc.AttentionItem{
				Kind:         AttentionDagBlocked,
				Key:          "dag-blocked:" + g.ID,
				TaskId:       taskID,
				Retry:        retry,
				ChannelId:    g.ChannelId,
				ChannelName:  channelNameFor(in.Channels, g.ChannelId),
				RunId:        g.RunID,
				Source:       dagSource(in.Channels, g),
				Text:         text,
				Action:       "Review",
				WaitingSince: g.UpdatedTs,
				EffortOID:    blockedEffort,
				ChunkLabel:   blockedChunk,
				Why:          why,
				LeadHas:      leadHas,
			})
		}
	}

	for oref, p := range in.PendingAsks {
		// a plan task's question is its lead's until the lead forwards it or its deadline passes
		if escalated[oref] || p.Owner == agentask.AskOwner_Lead {
			continue
		}
		from := askerOf(in, byOID, oref)
		// a channel-less ask is a standalone agent: its tab is how the Brief reaches it
		tabORef := ""
		if from.ch.OID == "" {
			tabORef = from.tabORef
		}
		askEffort, askChunk := attribution(from.run)
		asks = append(asks, wshrpc.AttentionItem{
			Kind:         AttentionAsk,
			Key:          "ask:" + oref,
			ChannelId:    from.ch.OID,
			ChannelName:  from.ch.Name,
			RunId:        runID(from.run),
			Source:       from.source,
			Text:         askText(p.Questions),
			Action:       "Answer",
			AskORef:      oref,
			WaitingSince: p.Ts,
			ORef:         tabORef,
			EffortOID:    askEffort,
			ChunkLabel:   askChunk,
			Why:          from.paused,
		})
	}
	// a prompt stops one agent, as its question does
	for _, a := range in.Agents {
		asks = append(asks, agentItem(a, askerOf(in, byOID, a.BlockORef)))
	}

	// an initiative's gate stops everything new in it, so it ranks with the holds, oldest first among them
	holds = append(holds, initiativeItems(in)...)

	var orphans []wshrpc.AttentionItem
	for _, tab := range in.OrphanTabs {
		orphans = append(orphans, orphanItem(tab))
	}

	chunks := blockedChunkItems(in.Initiatives)

	// Kind is the priority claim — a hold blocks a whole run, an ask blocks one worker. Age only
	// breaks ties inside a kind. Key is the final tiebreak so map iteration cannot reorder equal items.
	for _, group := range [][]wshrpc.AttentionItem{holds, escalations, asks, unverified, orphans, chunks} {
		g := group
		sort.SliceStable(g, func(i, j int) bool {
			if g[i].WaitingSince != g[j].WaitingSince {
				return g[i].WaitingSince < g[j].WaitingSince
			}
			return g[i].Key < g[j].Key
		})
	}
	leadBeforeItsDag(holds)

	out := make([]wshrpc.AttentionItem, 0, len(holds)+len(escalations)+len(asks)+len(unverified)+len(orphans)+len(chunks))
	out = append(out, holds...)
	out = append(out, escalations...)
	out = append(out, asks...)
	// an unverified outcome holds nothing at all: the run is done
	out = append(out, unverified...)
	out = append(out, orphans...)
	out = append(out, chunks...)
	return out
}

// attentionAsker is the agent behind an ask or a prompt: where it belongs, its tab, and the line saying it is paused.
type attentionAsker struct {
	ch      AttentionChannel
	run     *waveobj.Run
	source  string
	tabORef string // "" when its tab is not known
	paused  string
}

func askerOf(in AttentionInput, byOID map[string]AttentionChannel, blockORef string) attentionAsker {
	workerORef := in.AskWorkerORef[blockORef]
	a := attentionAsker{ch: byOID[in.AskChannel[blockORef]], source: in.AskWorker[blockORef]}
	if strings.HasPrefix(workerORef, "tab:") {
		a.tabORef = workerORef
	}
	standalone := a.ch.OID == "" && a.tabORef != ""
	if a.source == "" && standalone {
		a.source = "agent"
	} else if a.source == "" {
		a.source = "worker"
	}
	a.run = runForWorker(a.ch.Runs, workerORef)
	if standalone {
		a.paused = "The agent is paused until you answer."
	} else {
		a.paused = fmt.Sprintf("%s is paused until you answer.", askerName(a.run, "Its ", a.source))
	}
	return a
}

// leadBeforeItsDag moves each stopped run's item up to its own blocked dag's, when the dag blocked first: bringing
// the lead back is the first move, and it may settle the other.
func leadBeforeItsDag(holds []wshrpc.AttentionItem) {
	for i, it := range holds {
		if it.Kind != AttentionRunStopped {
			continue
		}
		j := slices.IndexFunc(holds[:i], func(h wshrpc.AttentionItem) bool {
			return h.Kind == AttentionDagBlocked && h.RunId == it.RunId
		})
		if j >= 0 {
			copy(holds[j+1:i+1], holds[j:i])
			holds[j] = it
		}
	}
}

// runsOwnAgent reports a run a person or conductor started, whose agent is its lead or its one worker, as opposed
// to one the engine started for a task or a stage. Mirrors runstopped.ts's isEngineChild.
func runsOwnAgent(run *waveobj.Run) bool {
	return run != nil && run.TaskId == "" && run.StageRole == ""
}

// agentRole is what a run's own agent is called.
func agentRole(run *waveobj.Run) string {
	if run.Mode == RunMode_Orchestrator {
		return "lead"
	}
	return "worker"
}

// askerName is who a question's why-line says is paused. A row sourced by its run says which of the run's agents,
// after its ("Its " or "its "), since the source names the run; any other asker is its own source.
func askerName(run *waveobj.Run, its, source string) string {
	if !runsOwnAgent(run) {
		return source
	}
	return its + agentRole(run)
}

// runStoppedItem is an unfinished run whose own agent stopped and which nothing brings back by itself. It reads the
// run as runstopped.ts does, so the list and the surfaces agree on who stopped and on the way back.
func runStoppedItem(ch AttentionChannel, run *waveobj.Run, dags []*waveobj.TaskGroup) (wshrpc.AttentionItem, bool) {
	if !runsOwnAgent(run) || run.Status == RunStatus_Done || run.Status == RunStatus_Cancelled {
		return wshrpc.AttentionItem{}, false
	}
	phaseIdx := slices.IndexFunc(run.Phases, func(p waveobj.RunPhase) bool {
		return p.State == PhaseState_Running || p.State == PhaseState_Blocked || p.State == PhaseState_Failed
	})
	failed := phaseIdx >= 0 && run.Phases[phaseIdx].State == PhaseState_Failed
	var text string
	var since int64
	switch {
	case run.LeadDown != nil:
		if run.LeadDown.Returning {
			return wshrpc.AttentionItem{}, false
		}
		text, since = leadDownWords[run.LeadDown.State], run.LeadDown.Ts
		if text == "" {
			text = leadDownWords["exited"]
		}
	case run.DagORef == "" && run.Status == RunStatus_Blocked && failed:
		text, since = agentRole(run)+" exited", run.Phases[phaseIdx].DoneTs
	default:
		return wshrpc.AttentionItem{}, false
	}

	var action, why string
	if run.DagORef != "" {
		action, why = "Relaunch lead", "Relaunch the lead to go on, or cancel the run."
		if i := slices.IndexFunc(dags, func(g *waveobj.TaskGroup) bool { return g.RunID == run.ID }); i >= 0 {
			why = fmt.Sprintf("%d of %d tasks done. %s", doneTasks(dags[i]), len(dags[i].Tasks), why)
		}
	} else {
		action, why = "Open", "It has no session to resume, so cancel the run once you have what you need."
		if _, ok := ResumeWorkerArgs(run.Runtime, run.SessionId, nil, ""); ok && failed && run.SessionId != "" {
			action, why = "Resume", "Resume continues its session where it stopped, or cancel the run."
		}
		why = fmt.Sprintf("Its changes so far are still in %s. %s", fixTree(run), why)
	}
	effortOID, chunkLabel := attribution(run)
	return wshrpc.AttentionItem{
		Kind:         AttentionRunStopped,
		Key:          "run-stopped:" + run.ID,
		ChannelId:    ch.OID,
		ChannelName:  ch.Name,
		RunId:        run.ID,
		Source:       runSource(run),
		Text:         text,
		Action:       action,
		PhaseIdx:     max(phaseIdx, 0),
		WaitingSince: since,
		EffortOID:    effortOID,
		ChunkLabel:   chunkLabel,
		Why:          why,
	}, true
}

// orphanItem is a worker whose parent's tab closed: its answer waits to be read, and the worker is stopped.
func orphanItem(tab *waveobj.Tab) wshrpc.AttentionItem {
	source := strings.TrimSpace(tab.Meta.GetString(waveobj.MetaKey_SessionLabel, ""))
	if source == "" {
		source = tab.Name
	}
	answer := tab.Meta.GetString(MetaWorkerOrphanAnswer, "")
	if answer == "" {
		answer = "no answer"
	}
	return wshrpc.AttentionItem{
		Kind:         AttentionWorkerOrphan,
		Key:          "worker-orphan:" + tab.OID,
		ORef:         waveobj.MakeORef(waveobj.OType_Tab, tab.OID).String(),
		Source:       source,
		Text:         "Parent ended · " + answer,
		Action:       "Acknowledge",
		WaitingSince: int64(tab.Meta.GetFloat(MetaWorkerOrphaned, 0)),
		Why:          "Its parent's tab closed before the answer reached it, so the worker stopped. Open its tab to read the answer, then acknowledge it.",
	}
}

// OrphanAnswerLine is the orphan mark's answer: the answer's first line, as one row's text.
func OrphanAnswerLine(answer string) string {
	return rowLine(firstLine(strings.TrimSpace(answer)))
}

// landHeldItem is a done run whose branch the engine did not merge back, with the reason. The run's work is
// finished and waits only on the human clearing the reason, or dismissing the item.
func landHeldItem(ch AttentionChannel, run *waveobj.Run) (wshrpc.AttentionItem, bool) {
	// mirrors orchestrate.LandState_Held
	if run.Land == nil || run.Land.State != "held" || run.Land.Dismissed {
		return wshrpc.AttentionItem{}, false
	}
	effortOID, chunkLabel := attribution(run)
	why := fmt.Sprintf("The work is on wave/%s. Clear the reason, then run `wsh runs land %s`.", run.ID, run.ID)
	if run.Land.Dirty {
		why = fmt.Sprintf("The work is on wave/%s. It lands by itself once those changes are committed, stashed or moved aside; `wsh runs land %s` tries now.", run.ID, run.ID)
	}
	if run.Land.Busy {
		why = fmt.Sprintf("The work is on wave/%s. It lands by itself once the other landing lets go of the checkout; `wsh runs land %s` tries now.", run.ID, run.ID)
	}
	return wshrpc.AttentionItem{
		Kind:         AttentionRunLandHeld,
		Key:          "run-land-held:" + run.ID,
		ChannelId:    ch.OID,
		ChannelName:  ch.Name,
		RunId:        run.ID,
		Checkout:     run.Land.Dirty || run.Land.Busy,
		Source:       runSource(run),
		Text:         "The run's branch was not merged back: " + run.Land.Reason,
		Reason:       run.Land.Reason,
		Action:       "Review",
		WaitingSince: run.CompletedTs,
		EffortOID:    effortOID,
		ChunkLabel:   chunkLabel,
		Why:          why,
	}, true
}

// unverifiedItem is a done run whose result nothing fully checked: the final stage's unverified reasons, and
// the land's notes (a base that moved under the run). It stays until the human acknowledges it.
func unverifiedItem(ch AttentionChannel, run *waveobj.Run) (wshrpc.AttentionItem, bool) {
	if run.Status != RunStatus_Done || run.VerificationAckTs != 0 {
		return wshrpc.AttentionItem{}, false
	}
	var reasons []string
	// mirrors orchestrate.FinalState_Unverified
	if ev := run.Evidence; ev != nil && ev.Verification != nil && ev.Verification.State == "unverified" {
		reasons = append(reasons, ev.Verification.Reasons...)
	}
	if run.Land != nil {
		reasons = append(reasons, run.Land.Notes...)
	}
	if len(reasons) == 0 {
		return wshrpc.AttentionItem{}, false
	}
	effortOID, chunkLabel := attribution(run)
	return wshrpc.AttentionItem{
		Kind:         AttentionRunUnverified,
		Key:          "run-unverified:" + run.ID,
		ChannelId:    ch.OID,
		ChannelName:  ch.Name,
		RunId:        run.ID,
		Source:       runSource(run),
		Text:         fmt.Sprintf("Finished, but %d %s not verified.", len(reasons), pluralThings(len(reasons))),
		Action:       "Acknowledge",
		WaitingSince: run.CompletedTs,
		EffortOID:    effortOID,
		ChunkLabel:   chunkLabel,
		Why:          fmt.Sprintf("Not verified: %s. Once read, acknowledge it with `wsh runs ack %s`.", strings.TrimRight(strings.Join(reasons, "; "), "."), run.ID),
	}, true
}

// workflowScanItem is a scan run whose agent waits on the owner's picks. A run cancelled or finished mid-scan can
// keep a stale picking state, so the run's own status decides, not the scan's.
func workflowScanItem(ch AttentionChannel, run *waveobj.Run) (wshrpc.AttentionItem, bool) {
	scan := run.WorkflowScan
	if scan == nil || scan.State != waveobj.WorkflowScanState_Picking ||
		run.Status == RunStatus_Done || run.Status == RunStatus_Cancelled {
		return wshrpc.AttentionItem{}, false
	}
	suggestions := 0
	for _, v := range scan.Verdicts {
		if v.Verdict == waveobj.WorkflowScanVerdict_Suggest {
			suggestions++
		}
	}
	return wshrpc.AttentionItem{
		Kind:         AttentionWorkflowScan,
		Key:          "workflow-scan:" + run.ID,
		ChannelId:    ch.OID,
		ChannelName:  ch.Name,
		RunId:        run.ID,
		ORef:         "workflowscan:" + run.ID,
		Source:       "Workflow scan",
		Text:         fmt.Sprintf("%d suggestions to decide", suggestions),
		Action:       "Decide",
		WaitingSince: run.CreatedTs,
		Why:          "The scan's agent waits for your picks in Usage › Workflow.",
	}, true
}

func pluralThings(n int) string {
	if n == 1 {
		return "thing was"
	}
	return "things were"
}

// askQuestionMax bounds the ask row's text. Every other row carries one short sentence, and an agent's
// question can run to a paragraph — a row that wraps to five lines pushes the rest of the queue off the
// screen, which is the opposite of what this list is for.
const askQuestionMax = 140

// askFallbackText is what the row said for every ask before it carried the question. Kept as the
// degraded reading: a malformed ask should still produce a row you can act on.
const askFallbackText = "Waiting on your reply"

// askText is the agent's own question. The registry has carried it all along (PendingAsk.Questions),
// and printing a fixed literal instead meant a queue of three asks said the same thing three times,
// so the human had to open each one to find out which was worth answering.
func askText(qs []baseds.AgentAskQuestion) string {
	if len(qs) == 0 {
		return askFallbackText
	}
	if title := docReviewTitle(qs); title != "" {
		return title
	}
	q := rowLine(qs[0].Question)
	if q == "" {
		return askFallbackText
	}
	if len(qs) > 1 {
		// a multi-question ask is one picker sequence, so say the first question is not all of it —
		// otherwise the row understates what answering actually costs.
		q = fmt.Sprintf("%s (+%d more)", q, len(qs)-1)
	}
	return q
}

// docReviewTitle is the review dialog's title for an ask that opens it, and "" for any other: one question under a
// known header whose first line is a .md path, as parseDocReview in docreview.ts decides. Its raw first line is a
// file path, which as a row says nothing of what is asked.
func docReviewTitle(qs []baseds.AgentAskQuestion) string {
	if len(qs) != 1 {
		return ""
	}
	path := strings.TrimSpace(firstLine(strings.TrimSpace(qs[0].Question)))
	path = strings.TrimSuffix(strings.TrimPrefix(path, "`"), "`")
	if !strings.HasSuffix(strings.ToLower(path), ".md") {
		return ""
	}
	return docReviewTitles[strings.ToLower(strings.TrimSpace(qs[0].Header))]
}

// rowLine is s as one row's text: its whitespace collapsed and cut to askQuestionMax runes.
func rowLine(s string) string {
	// Fields+Join rather than a newline replace: a question is composed for a terminal picker and can
	// carry hard-wrapped lines and runs of padding, all of which have to collapse for a one-line row.
	line := strings.Join(strings.Fields(s), " ")
	if r := []rune(line); len(r) > askQuestionMax {
		// runes, not bytes: a byte slice would cut a multi-byte character in half and emit invalid UTF-8.
		line = string(r[:askQuestionMax]) + "…"
	}
	return line
}

// dagSource is the attention source line for a dag item: its title, else the owning run's goal.
func dagSource(channels []AttentionChannel, g *waveobj.TaskGroup) string {
	if g.Title != "" {
		return goalHeadline(g.Title)
	}
	for _, ch := range channels {
		for _, run := range ch.Runs {
			if run.ID == g.RunID {
				return goalHeadline(run.Goal)
			}
		}
	}
	return "orchestration dag"
}

func channelNameFor(channels []AttentionChannel, oid string) string {
	for _, ch := range channels {
		if ch.OID == oid {
			return ch.Name
		}
	}
	return ""
}

// attentionMessageWindow bounds the per-channel message read. Only escalation cards are scanned, and a
// card whose ask is no longer pending is dropped by the registry check anyway — recent history suffices.
const attentionMessageWindow = 50

// GatherAttention reads the live inputs and builds the list. Channels and runs come from the store;
// pending asks come from the in-process registry, which is why this list is authoritative for the
// current server lifetime rather than absolutely (a wavesrv restart empties it until agents re-raise).
// The store reads are the Shared ones: the cockpit polls this, and decoding every run, dag and report
// on each poll was most of what wavesrv allocated. Nothing here or in BuildAttention may modify them.
func GatherAttention(ctx context.Context) ([]wshrpc.AttentionItem, error) {
	chans, err := wstore.GetChannelsShared(ctx)
	if err != nil {
		return nil, fmt.Errorf("listing channels: %w", err)
	}
	runsByChannel := make(map[string][]*waveobj.Run, len(chans))
	for _, ch := range chans {
		runs, err := wstore.GetChannelRunsShared(ctx, ch.OID)
		if err != nil {
			return nil, fmt.Errorf("getting runs for channel %s: %w", ch.OID, err)
		}
		runsByChannel[ch.OID] = runs
	}
	return GatherAttentionFromLedger(ctx, chans, runsByChannel)
}

// GatherAttentionFromLedger builds the attention list from channel/run rows the caller already holds,
// skipping the second full channels+runs read. Callers without them should use GatherAttention.
func GatherAttentionFromLedger(ctx context.Context, chans []*waveobj.Channel, runsByChannel map[string][]*waveobj.Run) ([]wshrpc.AttentionItem, error) {
	pendingAsks, err := livePendingAsks(ctx)
	if err != nil {
		return nil, err
	}
	in := AttentionInput{
		PendingAsks:   pendingAsks,
		AskChannel:    map[string]string{},
		AskWorker:     map[string]string{},
		AskWorkerORef: map[string]string{},
		DagEvents:     map[string][]waveobj.RunEvent{},
	}
	for _, ch := range chans {
		msgs, err := wstore.GetChannelMessages(ctx, ch.OID, 0, attentionMessageWindow)
		if err != nil {
			return nil, fmt.Errorf("getting messages for channel %s: %w", ch.OID, err)
		}
		in.Channels = append(in.Channels, AttentionChannel{
			OID: ch.OID, Name: ch.Name, Runs: runsByChannel[ch.OID], Messages: msgs,
		})
	}
	tabs, err := wstore.GetAllTabsShared(ctx)
	if err != nil {
		return nil, fmt.Errorf("listing tabs: %w", err)
	}
	in.Agents, err = waitingAgents(ctx, tabs, pendingAsks)
	if err != nil {
		return nil, err
	}
	asking := slices.Collect(maps.Keys(in.PendingAsks))
	for _, a := range in.Agents {
		asking = append(asking, a.BlockORef)
	}
	for _, blockORef := range asking {
		workerORef := ChannelOwnerORef(ctx, blockORef)
		in.AskWorkerORef[blockORef] = workerORef
		owner, _, source := ResolveAskOwner(ctx, workerORef)
		if owner != nil {
			in.AskChannel[blockORef] = owner.OID
		}
		if source != "" {
			in.AskWorker[blockORef] = source
		}
	}
	// engine DAGs: load the group of every run carrying a DagORef (children share the owner's oref,
	// so dedupe by dag id); non-loadable groups are skipped — attention degrades gracefully.
	seenDags := map[string]bool{}
	for _, ch := range in.Channels {
		for _, run := range ch.Runs {
			if run.DagORef == "" || seenDags[run.DagORef] {
				continue
			}
			seenDags[run.DagORef] = true
			g, gerr := wstore.GetDagShared(ctx, run.DagORef)
			if gerr != nil {
				continue
			}
			in.Dags = append(in.Dags, g)
			if g.Status != "blocked" || !slices.ContainsFunc(g.Tasks, forwardable) {
				continue
			}
			evs, err := wstore.QueryRunEventsByKind(ctx, g.ChannelId, g.RunID, forwardedFailureKinds, 0)
			if err != nil {
				// the item then reads as the lead's, as it did before the forward
				log.Printf("attention: reading the forwards of run %s: %v", g.RunID, err)
				continue
			}
			in.DagEvents[g.ID] = evs
		}
	}
	for _, tab := range tabs {
		if tab.Meta.HasKey(MetaWorkerOrphaned) {
			in.OrphanTabs = append(in.OrphanTabs, tab)
		}
	}
	in.Initiatives, err = gatherInitiatives(ctx)
	if err != nil {
		return nil, err
	}
	return BuildAttention(in), nil
}

// gatherInitiatives is every initiative in the autonomous mode, with the branch's git facts for the ones whose
// review card needs them, and every other one with a blocked chunk to list.
func gatherInitiatives(ctx context.Context) ([]AttentionInitiative, error) {
	efforts, err := effortstore.GetAll(ctx)
	if err != nil {
		return nil, fmt.Errorf("listing initiatives: %w", err)
	}
	gitCtx, cancel := context.WithTimeout(ctx, initiativeGitTimeout)
	defer cancel()
	var out []AttentionInitiative
	for _, e := range efforts {
		a := e.Autonomy
		if a == nil && len(listedBlockedChunks(e)) == 0 {
			continue
		}
		ini := AttentionInitiative{Effort: e}
		if a != nil && a.State == waveobj.EffortAuto_Review && (a.Merge == nil || a.Merge.State != landStateHeld) && a.Worktree != "" && a.Branch != "" {
			ini.Git = initiativeGitFacts(gitCtx, a)
		}
		out = append(out, ini)
	}
	return out, nil
}

// livePendingAsks is the registry's pending asks minus the ones whose agent is gone. Closing an
// agent's terminal deletes the block but nothing tells the ask registry, so the ask outlived the
// thing that raised it and the attention badge kept counting a question nobody could answer. Pruning
// here rather than off the blockclose event also survives a missed event: every poll re-checks.
// A pruned ask is retired for real — claimed, its --wait caller cancelled, and cleared to the
// frontend — not just filtered out of this one response.
//
// Two ways to be gone: the block object is deleted, or the block is a kept shell whose process ended
// without a clear ever coming.
func livePendingAsks(ctx context.Context) (map[string]agentask.PendingAsk, error) {
	pendingAsks := agentask.GlobalRegistry.List()
	for oref, pending := range pendingAsks {
		parsed, err := waveobj.ParseORef(oref)
		if err != nil || parsed.OType != waveobj.OType_Block {
			continue
		}
		block, err := wstore.DBGet[*waveobj.Block](ctx, parsed.OID)
		if err != nil {
			return nil, fmt.Errorf("checking pending ask block %s: %w", parsed.OID, err)
		}
		if block != nil {
			// a kept block whose process ended has no clear coming: the agent that would send it is gone
			rs := controllerStatusFn(parsed.OID)
			if rs == nil || rs.ShellProcStatus != blockcontroller.Status_Done {
				continue
			}
		}
		delete(pendingAsks, oref)
		claimed, ok := agentask.GlobalRegistry.Claim(oref, pending.AskId)
		if !ok {
			continue
		}
		agentask.GlobalRegistry.ResolveWaiter(claimed.AskId, agentask.WaitResult{Cancelled: true})
		PublishAgentAsk(baseds.AgentAskData{ORef: oref, AskId: claimed.AskId, Cleared: true})
	}
	return pendingAsks, nil
}
