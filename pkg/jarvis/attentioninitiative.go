// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
//
// Pure: the waiting cards of an autonomous initiative. Each state that stops on the human (the check-in, the
// branch review, a held merge, a finished main landing) is one card, computed from the initiative's Autonomy
// record and chunks. Only the review card reads git, and it reads it through InitiativeGit, gathered outside.

package jarvis

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/wavetermdev/waveterm/pkg/gitinfo"
	"github.com/wavetermdev/waveterm/pkg/util/gitexe"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
)

const (
	AttentionInitiativeCheckIn = "initiative-checkin"
	AttentionInitiativeReview  = "initiative-review"
	AttentionInitiativeHeld    = "initiative-held"
	AttentionInitiativeDone    = "initiative-done"
)

// mirrors the effort chunk statuses (waveobj.EffortChunk.Status) and the effort event kind effortops writes.
const (
	chunkStatusDone     = "done"
	chunkStatusActive   = "active"
	chunkStatusDeferred = "deferred"
	chunkStatusBlocked  = "blocked"
	effortStatusDone    = "done"
	effortStatusArchive = "archived"
	eventChunkAdded     = "chunk-added"
	// blockedNoteHead starts the trail note setChunkStatus writes on a chunk it blocks: "marked blocked · <what it needs>"
	blockedNoteHead = "marked " + chunkStatusBlocked
	// mirrors orchestrate.LandState_Held
	landStateHeld = "held"
)

// initiativeGitTimeout bounds the git reads of every review card together, well inside GetAttention's 5s rpc budget: past
// it the cards show no facts, where the rpc timing out would drop the whole list.
const initiativeGitTimeout = 2 * time.Second

// InitiativeGit is what the review card reads off the initiative's branch: its own changes against main, and
// when main was last merged into it (0 when never).
type InitiativeGit struct {
	Add      int
	Del      int
	Files    int
	SyncedTs int64
}

// AttentionInitiative is an initiative that may wait on the human, with the git facts an autonomous one's review card needs.
type AttentionInitiative struct {
	Effort *waveobj.Effort
	Git    InitiativeGit
}

func initiativeItems(in AttentionInput) []wshrpc.AttentionItem {
	var out []wshrpc.AttentionItem
	for _, ini := range in.Initiatives {
		if it, ok := initiativeItem(ini, in.NowMs); ok {
			out = append(out, it)
		}
	}
	return out
}

func initiativeItem(ini AttentionInitiative, nowMs int64) (wshrpc.AttentionItem, bool) {
	e := ini.Effort
	if e == nil || e.Autonomy == nil {
		return wshrpc.AttentionItem{}, false
	}
	a := e.Autonomy
	item := wshrpc.AttentionItem{EffortOID: e.OID, Source: e.Title, WaitingSince: e.UpdatedTs}
	switch {
	case a.State == waveobj.EffortAuto_CheckIn:
		item.Kind, item.Action = AttentionInitiativeCheckIn, "Decide"
		item.Text = fmt.Sprintf("grew from %d to %d chunks. Keep going?", a.Baseline, len(e.Chunks))
		item.Why = checkInWhy(e)
		item.Reason = "nothing new starts"
		item.WaitingSince = a.CheckInTs
	case a.State == waveobj.EffortAuto_Review && a.Merge != nil && a.Merge.State == landStateHeld:
		item.Kind, item.Action = AttentionInitiativeHeld, "Review"
		item.Text = "merge held: " + rowLine(firstLine(a.Merge.Reason))
		item.Why = a.Merge.Reason
		item.Reason = "branch kept as it was"
	case a.State == waveobj.EffortAuto_Review:
		item.Kind, item.Action = AttentionInitiativeReview, "Review"
		next := "Review the branch and merge."
		if a.NoCommits {
			next = "Nothing to merge."
		}
		item.Text = howItEnded(a) + ". " + next
		item.Why = fmt.Sprintf("%s · %d chunks landed · +%d −%d in %d files · %d went to follow-ups",
			a.Branch, countChunks(e, chunkStatusDone), ini.Git.Add, ini.Git.Del, ini.Git.Files, countChunks(e, chunkStatusDeferred))
		synced := ini.Git.SyncedTs
		if synced == 0 {
			synced = a.HandoffTs
		}
		item.Reason = "synced with main " + ageText(nowMs-synced)
	case a.State == waveobj.EffortAuto_Done && a.Landing == "main" && !a.Acked:
		item.Kind, item.Action = AttentionInitiativeDone, "Acknowledge"
		landed := countChunks(e, chunkStatusDone)
		item.Text = fmt.Sprintf("%s, %d %s on main", howItEnded(a), landed, pluralOf(landed, "chunk"))
		item.Why = a.Summary
		item.Reason = "lands on main"
	default:
		return wshrpc.AttentionItem{}, false
	}
	item.Key = item.Kind + ":" + e.OID
	return item, true
}

// listedBlockedChunks is e's blocked chunks while Hub lists e.
func listedBlockedChunks(e *waveobj.Effort) []waveobj.EffortChunk {
	if e == nil || e.Status == effortStatusDone || e.Status == effortStatusArchive {
		return nil
	}
	var out []waveobj.EffortChunk
	for _, c := range e.Chunks {
		if c.Status == chunkStatusBlocked {
			out = append(out, c)
		}
	}
	return out
}

func blockedChunkItems(initiatives []AttentionInitiative) []wshrpc.AttentionItem {
	var out []wshrpc.AttentionItem
	for _, ini := range initiatives {
		for _, c := range listedBlockedChunks(ini.Effort) {
			since, needs := blockedSince(c)
			out = append(out, wshrpc.AttentionItem{
				Kind:         AttentionChunkBlocked,
				Key:          fmt.Sprintf("chunk:effort:%s:%s", ini.Effort.OID, c.Label),
				Source:       ini.Effort.Title,
				Text:         c.Label,
				Action:       "Open",
				WaitingSince: since,
				EffortOID:    ini.Effort.OID,
				ChunkLabel:   c.Label,
				Why:          needs,
			})
		}
	}
	return out
}

// blockedSince is when a chunk was last marked blocked and what it needs, read off its trail. One blocked before the
// trail recorded statuses has no mark: it has waited at least since its last change, and says no need.
func blockedSince(c waveobj.EffortChunk) (since int64, needs string) {
	since = c.UpdatedTs
	marked := int64(-1)
	for _, n := range c.Notes {
		if rest, ok := strings.CutPrefix(n.Text, blockedNoteHead); ok && n.Ts >= marked {
			marked, since = n.Ts, n.Ts
			needs = rowLine(firstLine(strings.TrimPrefix(rest, " · ")))
		}
	}
	return since, needs
}

// mirrored in the frontend's autonomymodel.ts (NOT_MET), which the report and the band count by
const readingNotMet = "not met"

// howItEnded is how a finished initiative stands against its done line. Only a stop or a filed report says more than
// "finished".
func howItEnded(a *waveobj.EffortAutonomy) string {
	met, total := 0, 0
	if a.ReportData != nil {
		total = len(a.ReportData.Done)
		for _, c := range a.ReportData.Done {
			if !strings.HasPrefix(strings.ToLower(c.Reading), readingNotMet) {
				met++
			}
		}
	}
	ended := "finished"
	switch {
	case a.StoppedTs > 0:
		ended = "stopped"
	case total > 0 && met == total:
		return "done line met"
	}
	if total == 0 {
		return ended
	}
	return fmt.Sprintf("%s, %d of %d done %s met", ended, met, total, pluralOf(total, "clause"))
}

func pluralOf(n int, word string) string {
	if n == 1 {
		return word
	}
	return word + "s"
}

func countChunks(e *waveobj.Effort, status string) int {
	n := 0
	for _, c := range e.Chunks {
		if c.Status == status {
			n++
		}
	}
	return n
}

// checkInWhy counts what was taken in from the chunk-added events since the hand-off: the kickoff's own
// chunk plan was added before it and is the baseline, not growth.
func checkInWhy(e *waveobj.Effort) string {
	added, newest := 0, ""
	for _, ev := range e.Events {
		if ev.Kind == eventChunkAdded && ev.Ts >= e.Autonomy.HandoffTs {
			added++
			newest = ev.Label
		}
	}
	why := fmt.Sprintf("%d landed · %d live · %d taken in since kickoff",
		countChunks(e, chunkStatusDone), countChunks(e, chunkStatusActive), added)
	if newest != "" {
		why += " · newest: " + newest
	}
	return why
}

func ageText(ms int64) string {
	d := time.Duration(ms) * time.Millisecond
	switch {
	case d < time.Minute:
		return "just now"
	case d < time.Hour:
		return fmt.Sprintf("%dm ago", int(d.Minutes()))
	case d < 24*time.Hour:
		return fmt.Sprintf("%dh ago", int(d.Hours()))
	}
	return fmt.Sprintf("%dd ago", int(d.Hours()/24))
}

// initiativeGitFacts reads the branch's own changes against main (the three-dot diff, so main's progress is not
// the branch's) and the newest merge of main into it, from the initiative's worktree. A tree that cannot be
// read yields zero facts: the card still shows, with counts of nothing, rather than hiding a gate. The caller
// owns the time budget: a fixed one here made a test's facts partial whenever process spawns ran slow under load.
func initiativeGitFacts(ctx context.Context, a *waveobj.EffortAutonomy) InitiativeGit {
	mainRef, err := gitinfo.DefaultBranch(ctx, a.Worktree)
	if err != nil || mainRef == "" {
		return InitiativeGit{}
	}
	// the branch lands into the local one (orchestrate.InitiativeBase), which can be ahead of origin's
	mainRef = strings.TrimPrefix(mainRef, "origin/")
	var facts InitiativeGit
	if numstat, err := gitOut(ctx, a.Worktree, "diff", "--numstat", mainRef+"..."+a.Branch); err == nil {
		for _, f := range parseNumstatStatus(numstat, "") {
			facts.Add += f.Add
			facts.Del += f.Del
			facts.Files++
		}
	}
	facts.SyncedTs = lastSyncWithMain(ctx, a.Worktree, mainRef, a.Branch)
	return facts
}

// lastSyncWithMain is the commit time of the newest merge on the branch whose second parent is already in main.
// A run's branch merged into the initiative branch is also a merge, but its tip is not in main.
func lastSyncWithMain(ctx context.Context, cwd, mainRef, branch string) int64 {
	out, err := gitOut(ctx, cwd, "log", "--merges", "--first-parent", "--format=%ct %P", mainRef+".."+branch)
	if err != nil {
		return 0
	}
	// every commit of the branch not in main, so a parent it lacks is in main: one call, where asking git per merge
	// launched a process for each run that landed
	own, err := gitOut(ctx, cwd, "rev-list", mainRef+".."+branch)
	if err != nil {
		return 0
	}
	notInMain := map[string]bool{}
	for _, commit := range strings.Fields(own) {
		notInMain[commit] = true
	}
	for _, line := range strings.Split(out, "\n") {
		cols := strings.Fields(line)
		if len(cols) < 3 || notInMain[cols[2]] {
			continue
		}
		secs, err := strconv.ParseInt(cols[0], 10, 64)
		if err != nil {
			return 0
		}
		return secs * 1000
	}
	return 0
}

func gitOut(ctx context.Context, cwd string, args ...string) (string, error) {
	out, err := gitexe.Command(ctx, append([]string{"-C", cwd}, args...)...).Output()
	return string(out), err
}
