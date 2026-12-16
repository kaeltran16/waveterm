// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package orchestrate

import (
	"context"
	"errors"
	"fmt"
	"log"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/wavetermdev/waveterm/pkg/effortstore"
	"github.com/wavetermdev/waveterm/pkg/jarvis"
	"github.com/wavetermdev/waveterm/pkg/util/gitexe"
	"github.com/wavetermdev/waveterm/pkg/util/keyedmutex"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wcore"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// Land states (Run.Land.State).
const (
	LandState_Pending = "pending"
	LandState_Landed  = "landed"
	LandState_Held    = "held"
)

// LandTimeout bounds one land: a re-run of Check and then Verify, each under VerifyTimeout, and the merge. The
// Verify's wait for the machine's Verify slot fits inside it by construction: verifySlotBound cuts that wait to the
// time left before this deadline less the Verify's own timeout.
const LandTimeout = 2*VerifyTimeout + 5*time.Minute

// landLocks keeps the automatic land after completion and a human's `wsh runs land` from merging one run twice.
var landLocks = keyedmutex.New()

// inProgressOps are the git operations a checkout can be stopped in the middle of. A merge on top of one would
// fold the run into the human's half-finished work.
var inProgressOps = []struct{ path, what string }{
	{"MERGE_HEAD", "a merge is in progress"},
	{"rebase-merge", "a rebase is in progress"},
	{"rebase-apply", "a rebase is in progress"},
	{"CHERRY_PICK_HEAD", "a cherry-pick is in progress"},
}

// LandRun merges a finished branch-landed run's wave/<runId> back into the branch the run started from, in the
// project checkout, then removes the landing tree and the branch. Anything that makes the merge unsafe holds it
// with a reason instead, and the checkout is left as it was. A run that landed in the checkout has nothing to
// merge and gets nil. force lands a run whose final stage failed; it is the human's call only.
func LandRun(ctx context.Context, channelID, runID string, force bool) (*waveobj.RunLand, error) {
	landLocks.Lock(runID)
	defer landLocks.Unlock(runID)
	return landRunLocked(ctx, channelID, runID, force, nil)
}

// landRunLocked is LandRun under the run's land lock. pre is the caller's reading of the checkout under that same
// lock hold, which the land reuses before it claims the checkout; nil reads it.
func landRunLocked(ctx context.Context, channelID, runID string, force bool, pre *landReading) (*waveobj.RunLand, error) {
	run, err := wstore.GetRun(ctx, channelID, runID)
	if err != nil {
		return nil, fmt.Errorf("loading run: %w", err)
	}
	if run.Land != nil && run.Land.State == LandState_Landed {
		return run.Land, nil
	}
	if run.LandPath == "" {
		return nil, nil
	}
	if run.Status != jarvis.RunStatus_Done {
		return nil, fmt.Errorf("run %s is %s; only a done run lands", runID, run.Status)
	}
	var g *waveobj.TaskGroup
	if run.DagORef != "" {
		if g, err = wstore.GetDag(ctx, run.DagORef); err != nil {
			return nil, fmt.Errorf("loading dag: %w", err)
		}
	}
	if err := saveLand(ctx, channelID, runID, &waveobj.RunLand{State: LandState_Pending}); err != nil {
		return nil, err
	}
	land := landRun(ctx, run, g, force, pre)
	if land.State == LandState_Held {
		// the engine's own retry of a dirty hold must not drop the human's force
		land.Force = force
	}
	if land.State == LandState_Landed {
		// before the save: a landed run never lands again, so a stop in between would leave its chunks open
		tickLandedChunks(ctx, g, land.Commit)
	}
	if err := saveLand(ctx, channelID, runID, land); err != nil {
		return nil, err
	}
	switch land.State {
	case LandState_Held:
		appendRunEvent(ctx, channelID, runID, waveobj.RunEventKindLandHeld, nil, map[string]any{"reason": land.Reason, "busy": land.Busy, "dirty": land.Dirty})
	case LandState_Landed:
		appendRunEvent(ctx, channelID, runID, waveobj.RunEventKindLanded, nil, map[string]any{"commit": land.Commit, "title": landedTitle(ctx, run, g, land.Commit)})
	}
	return land, nil
}

// errNoChunkTicks abandons an initiative update with no chunk to tick, so its file is not rewritten.
var errNoChunkTicks = errors.New("no chunk to tick")

// tickLandedChunks marks done the initiative chunks g's tasks built, now that the run landed as commit ("" when it
// has none). It never fails the land, which already happened: what it cannot tick is logged and left for the human.
func tickLandedChunks(ctx context.Context, g *waveobj.TaskGroup, commit string) {
	if g == nil || g.EffortOID == "" {
		return
	}
	landed := "landed"
	if commit != "" {
		landed += " " + commit
	}
	err := effortstore.Update(ctx, g.EffortOID, func(e *waveobj.Effort) error {
		ops := landedChunkOps(g, e, landed)
		if len(ops) == 0 {
			return errNoChunkTicks
		}
		return jarvis.ApplyEffortOps(e, ops, "", time.Now().UnixMilli())
	})
	if err != nil && !errors.Is(err, errNoChunkTicks) {
		log.Printf("dag %s: ticking the chunks of effort %s its tasks built: %v", g.OID, g.EffortOID, err)
	}
}

// landedChunkOps is one done op for each of e's open chunks that g's tasks name, when every task naming it landed:
// a chunk with a skipped task was only partly built.
func landedChunkOps(g *waveobj.TaskGroup, e *waveobj.Effort, landed string) []wshrpc.EffortOp {
	builtBy, partial := map[int][]string{}, map[int]bool{}
	for i := range g.Tasks {
		t := &g.Tasks[i]
		for _, chunk := range t.Chunks {
			idx, err := jarvis.ResolveChunkIndex(e, chunk)
			if err != nil {
				log.Printf("dag %s task %s: ticking its chunk on effort %s: %v", g.OID, t.ID, g.EffortOID, err)
				continue
			}
			if !taskLanded(g, t) {
				partial[idx] = true
			} else if !slices.Contains(builtBy[idx], t.ID) {
				builtBy[idx] = append(builtBy[idx], t.ID)
			}
		}
	}
	var ops []wshrpc.EffortOp
	for idx, c := range e.Chunks {
		ids := builtBy[idx]
		if len(ids) == 0 || partial[idx] || c.Status == "done" {
			continue
		}
		tasks := "task "
		if len(ids) > 1 {
			tasks = "tasks "
		}
		ops = append(ops, wshrpc.EffortOp{Op: "setChunkStatus", Chunk: strconv.Itoa(idx + 1), Status: "done",
			Note: fmt.Sprintf("%s (run %s, %s%s)", landed, g.RunID, tasks, strings.Join(ids, ", "))})
	}
	return ops
}

// tickChunksWithoutLand ticks the chunks of a run whose final stage let it through and which has no landing tree,
// so no land will.
func tickChunksWithoutLand(ctx context.Context, g *waveobj.TaskGroup) {
	if g.EffortOID == "" {
		return
	}
	owner, err := wstore.GetRun(ctx, g.ChannelId, g.RunID)
	if err != nil {
		log.Printf("dag %s: reading its run to tick the chunks of effort %s: %v", g.OID, g.EffortOID, err)
		return
	}
	if owner.LandPath == "" {
		tickLandedChunks(ctx, g, "")
	}
}

// retryHeldLands lands again each run held only by uncommitted changes in its checkout (RunLand.Dirty), once the
// land's own checkout check passes, each run held only by another landing's claim on the checkout (RunLand.Busy),
// once the claim is free, and each run held by its failed final stage once a rerun of the stage passed
// (finalHoldLifted). The changes and the claim are another session's, the human's or another landing's, so the
// engine waits for them to go instead of asking anyone to retry. The watchdog calls it every tick. A dismissed hold
// is the human's to retry, and a run whose land is already under way is skipped.
func retryHeldLands(ctx context.Context) {
	runs, err := wstore.GetRunsByLandState(ctx, LandState_Held)
	if err != nil {
		log.Printf("listing held lands: %v", err)
		return
	}
	for _, run := range runs {
		// a land that re-checks the run before it claims the checkout would run Check and Verify again on every tick
		// the claim is still held
		claimFreed := run.Land.Busy && !projectClaimed(run.ProjectPath)
		if run.Land.Dismissed || !(run.Land.Dirty || claimFreed || finalHoldLifted(ctx, run)) || !landLocks.TryLock(run.ID) {
			continue
		}
		goStage("land retry "+run.ID, func() {
			defer landLocks.Unlock(run.ID)
			pre := &landReading{merged: mergedCommit(ctx, run)}
			if pre.merged == "" {
				if pre.hold = landPrecheck(ctx, run); pre.hold != nil {
					return
				}
			}
			// a merge cut off halfway would leave the checkout mid-merge
			lctx, cancel := context.WithTimeout(context.WithoutCancel(ctx), LandTimeout)
			defer cancel()
			if _, err := landRunLocked(lctx, run.ChannelOID, run.ID, run.Land.Force, pre); err != nil {
				log.Printf("run %s: retrying its land: %v", run.ID, err)
			}
		})
	}
}

// finalHoldLifted says whether a run held by its failed final stage now has a final stage that lets it land: the
// human reran the stage and it passed, or ended unverified.
func finalHoldLifted(ctx context.Context, run *waveobj.Run) bool {
	if run.Land.Reason != finalFailedHold || run.DagORef == "" {
		return false
	}
	g, err := wstore.GetDag(ctx, run.DagORef)
	return err == nil && finalHold(g) == ""
}

func saveLand(ctx context.Context, channelID, runID string, land *waveobj.RunLand) error {
	if err := wstore.UpdateRun(ctx, channelID, runID, func(r *waveobj.Run) error {
		r.Land = land
		return nil
	}); err != nil {
		return fmt.Errorf("saving the land: %w", err)
	}
	wcore.SendWaveObjUpdate(waveobj.MakeORef(waveobj.OType_Run, runID))
	wcore.SendWaveObjUpdate(waveobj.MakeORef(waveobj.OType_Channel, channelID))
	return nil
}

func heldLand(reason string) *waveobj.RunLand {
	return &waveobj.RunLand{State: LandState_Held, Reason: reason}
}

// landPrecheck is the hold the land would meet in the checkout now, nil when there is none: the cheap checks that
// need neither Check nor Verify. The run-finished wake and the dirty-hold retry ask it too.
func landPrecheck(ctx context.Context, run *waveobj.Run) *waveobj.RunLand {
	if run.BaseBranch == "" {
		return heldLand(fmt.Sprintf("the run started on a detached HEAD, so wave/%s has no branch to merge into", run.ID))
	}
	if reason, dirty := checkoutHold(ctx, run); reason != "" {
		return &waveobj.RunLand{State: LandState_Held, Reason: reason, Dirty: dirty}
	}
	return nil
}

// branchLand is a branch the land merges into the checkout it forked from: a run's wave/<runId>, or an
// initiative's (LandInitiative), which the land treats as a run keyed by its branch.
type branchLand struct {
	run   *waveobj.Run       // ID keys the branch wave/<ID> and its tree LandPath; it merges into BaseBranch in ProjectPath
	g     *waveobj.TaskGroup // Check and Verify, re-run before the merge, and Final.Commit, the commit they passed on
	hold  string             // why it may not land, unless its work is already in the base
	what  string             // the branch's work as a hold names it
	rerun string             // a failed re-run's lead-in: why Check and Verify ran again
	retry string             // what lands it again once a hold is cleared
	pre   *landReading       // the caller's reading before the claim, nil when the land reads it itself
	keep  bool               // a landed branch and its tree stay, for a caller that saves the land before it removes them
}

// landReading is a land retry's reading of the checkout before it lands: each is git launches, and the land would
// otherwise read both again at once. hold is read only when merged is empty.
type landReading struct {
	merged string           // mergedCommit
	hold   *waveobj.RunLand // landPrecheck
}

// landRun makes a run's merge, or says why it may not.
func landRun(ctx context.Context, run *waveobj.Run, g *waveobj.TaskGroup, force bool, pre *landReading) *waveobj.RunLand {
	b := &branchLand{run: run, g: g, what: "the run", rerun: "the run changed after the final stage verified it, and ",
		retry: fmt.Sprintf("`wsh runs land %s`", run.ID), pre: pre}
	if !force {
		b.hold = finalHold(g)
	}
	return landBranch(ctx, b)
}

// landBranch makes the merge, or says why it may not. The cheap checks on the checkout run before the re-run of
// Check and Verify, so a held reason the human can fix at once is not minutes away, and again under the checkout
// claim, since the checkout can change while they run.
func landBranch(ctx context.Context, b *branchLand) *waveobj.RunLand {
	run, g := b.run, b.g
	if reason := landingTreeHold(ctx, b); reason != "" {
		return heldLand(reason)
	}
	var read landReading
	if b.pre != nil {
		read = *b.pre
	} else {
		read.merged = mergedCommit(ctx, run)
	}
	if commit := read.merged; commit != "" {
		// no branch means mergedCommit read EndCommit, which the evidence seal uses instead of the tip
		tip, _ := WorktreeHeadCommit(ctx, run.ProjectPath, run.ID)
		if !b.keep {
			removeLandedTree(ctx, run.ProjectPath, run.ID)
		}
		return &waveobj.RunLand{State: LandState_Landed, Commit: commit, Tip: tip}
	}
	if b.hold != "" {
		return heldLand(b.hold)
	}
	if b.pre == nil {
		read.hold = landPrecheck(ctx, run)
	}
	if read.hold != nil {
		return read.hold
	}
	project, branch := run.ProjectPath, "wave/"+run.ID
	reason, checkedBase, checkNote := reverifyHold(ctx, b)
	if reason != "" {
		return heldLand(reason)
	}
	claim, err := claimProject(project, runDagID(run, g), "land-back")
	if err != nil {
		return &waveobj.RunLand{State: LandState_Held, Reason: err.Error(), Busy: errors.Is(err, errProjectBusy)}
	}
	defer releaseProject(project, claim)
	if hold := landPrecheck(ctx, run); hold != nil {
		return hold
	}
	if reason := clearUntrackedCopies(ctx, project, branch); reason != "" {
		return heldLand(reason)
	}
	pre, err := ProjectHeadCommit(ctx, project)
	if err != nil {
		return heldLand("reading the checkout's head: " + err.Error())
	}
	title := landTitle(run, g, branchSubjects(ctx, project, pre, branch))
	if err := mergeShipped(ctx, project, branch, title, shippedPlans(g)); err != nil {
		return heldLand(mergeRefusal(ctx, project, run.BaseBranch, err))
	}
	land := &waveobj.RunLand{State: LandState_Landed}
	if land.Commit, err = ProjectHeadCommit(ctx, project); err != nil {
		log.Printf("run %s: reading the land's merge commit: %v", run.ID, err)
	}
	if land.Tip, err = WorktreeHeadCommit(ctx, project, run.ID); err != nil {
		log.Printf("run %s: reading the branch tip the land merged: %v", run.ID, err)
	}
	if checkNote != "" {
		land.Notes = append(land.Notes, checkNote)
	}
	if note := movedBaseNote(ctx, run, pre, checkedBase); note != "" {
		land.Notes = append(land.Notes, note)
	}
	if !b.keep {
		removeLandedTree(ctx, project, run.ID)
	}
	return land
}

// mergeShipped merges branch into the checkout as one --no-ff commit titled title that also deletes plans: a plan
// is deleted once it ships, and deleting it in the merge spares the run a wrap-up commit undoing its snapshot.
// A plan with unstaged edits in the checkout stays: one the branch left unchanged passes the land's overlap check, and
// deleting it would lose edits git never held. A refused step leaves the checkout mid-merge, for mergeRefusal to abort.
func mergeShipped(ctx context.Context, project, branch, title string, plans []string) error {
	plans, err := withoutUnstagedEdits(ctx, project, plans)
	if err != nil {
		return err
	}
	if len(plans) == 0 {
		_, err := git(ctx, project, "merge", "--no-ff", "-m", title, branch)
		return err
	}
	if _, err := git(ctx, project, "merge", "--no-ff", "--no-commit", branch); err != nil {
		return err
	}
	// the paths are repo-relative and the project can be a subfolder of its repository; a plan the merge does
	// not hold, such as one already deleted, is not an error. -f because the merge staged them
	args := []string{"rm", "-q", "-f", "--ignore-unmatch", "--"}
	for _, p := range plans {
		args = append(args, ":(top)"+filepath.ToSlash(p))
	}
	if _, err := git(ctx, project, args...); err != nil {
		return err
	}
	_, err = git(ctx, project, "commit", "-m", title)
	return err
}

// withoutUnstagedEdits is the paths, repo-relative, that have no unstaged edits in the checkout.
func withoutUnstagedEdits(ctx context.Context, project string, paths []string) ([]string, error) {
	if len(paths) == 0 {
		return nil, nil
	}
	out, err := git(ctx, project, "diff", "--name-only", "--no-renames", "-z")
	if err != nil {
		return nil, fmt.Errorf("listing the checkout's unstaged edits: %w", err)
	}
	edited := strings.Split(out, "\x00")
	return slices.DeleteFunc(slices.Clone(paths), func(p string) bool {
		return slices.Contains(edited, filepath.ToSlash(p))
	}), nil
}

// shippedPlans are the repo-relative paths of g's plan and its fix rounds' plans, each committed on the run's
// branch at submit. An absolute path is a plan the run never committed, which the land leaves alone. A run with
// no dag shipped none.
func shippedPlans(g *waveobj.TaskGroup) []string {
	if g == nil {
		return nil
	}
	var plans []string
	add := func(p string) {
		if p != "" && !filepath.IsAbs(p) && !slices.Contains(plans, p) {
			plans = append(plans, p)
		}
	}
	add(g.PlanPath)
	for _, t := range g.Tasks {
		if m := fixRoundLineRe.FindStringSubmatch(t.Description); m != nil {
			add(m[1])
		}
	}
	return plans
}

// landingTreeHold is why the land may not remove the run's landing tree, which every land ends by doing: changes
// nothing committed there would go with it. "" when there are none.
func landingTreeHold(ctx context.Context, b *branchLand) string {
	run := b.run
	changed, err := landingTreeChanges(ctx, run, false)
	if err != nil {
		return err.Error()
	}
	if len(changed) == 0 {
		return ""
	}
	// the changes of a merge someone left open are that merge's, not the run's
	if _, err := git(ctx, run.LandPath, "rev-parse", "-q", "--verify", "MERGE_HEAD"); err == nil {
		return midMergeHold(run)
	}
	return fmt.Sprintf("the landing tree %s has uncommitted changes to %s, which removing the tree would delete: commit them on wave/%s or drop them, then %s", run.LandPath, strings.Join(changed, ", "), run.ID, b.retry)
}

func midMergeHold(run *waveobj.Run) string {
	return "the landing tree " + run.LandPath + " is stopped mid-merge; finish or abort that merge there, then land again"
}

// removeLandingTree removes a landed run's tree and branch. A var so a test can hold the tree without timing a real
// removal of a held directory.
var removeLandingTree = RemoveRunWorktree

// removeLandedTree drops a landed run's tree and branch; the evidence keeps the branch's tip, so neither is needed.
func removeLandedTree(ctx context.Context, project, runID string) {
	if err := removeLandingTree(ctx, project, runID); err != nil {
		log.Printf("run %s landed; removing its landing tree: %v; retrying until its lead lets go of it", runID, err)
		go retryLandTreeRemoval(project, runID, removeLandingTree)
	}
}

// mergedCommit is the base's commit that took in a run's work already there, as when the human merged the branch
// by hand after a held land; empty when the work is not in the base. The work is the branch's tip, or, once the
// branch is gone, the commit the run completed on. The commit is the merge that has the tip as a parent, else the
// tip itself (a fast-forward, or a run with nothing to merge).
func mergedCommit(ctx context.Context, run *waveobj.Run) string {
	if run.BaseBranch == "" {
		return ""
	}
	tip, err := WorktreeHeadCommit(ctx, run.ProjectPath, run.ID)
	if err != nil {
		tip = run.EndCommit
	}
	if tip == "" {
		return ""
	}
	if tip, err = git(ctx, run.ProjectPath, "rev-parse", tip); err != nil {
		return ""
	}
	if _, err := git(ctx, run.ProjectPath, "merge-base", "--is-ancestor", tip, run.BaseBranch); err != nil {
		return ""
	}
	merges, _ := git(ctx, run.ProjectPath, "rev-list", "--merges", "--parents", "--ancestry-path", tip+".."+run.BaseBranch)
	for _, line := range strings.Split(merges, "\n") {
		if f := strings.Fields(line); len(f) > 2 && slices.Contains(f[2:], tip) {
			return f[0]
		}
	}
	return tip
}

// landTreeRetryEvery and landTreeRetryAttempts pace retryLandTreeRemoval over about five minutes; vars so a test
// can shorten them.
var (
	landTreeRetryEvery    = 10 * time.Second
	landTreeRetryAttempts = 30
)

// retryLandTreeRemoval removes a landed run's tree once its lead lets go of it. The land runs as the lead
// completes, while the tree is still its working directory, and on Windows only the lead's exit frees it. A lead
// that keeps its session past the retries leaves the tree to SweepWorktreeRoot.
func retryLandTreeRemoval(project, runID string, remove func(ctx context.Context, project, key string) error) {
	var err error
	for range landTreeRetryAttempts {
		time.Sleep(landTreeRetryEvery)
		if err = remove(context.Background(), project, runID); err == nil {
			return
		}
	}
	log.Printf("run %s: its landing tree is still held after %d attempts, left to the worktree sweep: %v", runID, landTreeRetryAttempts, err)
}

func runDagID(run *waveobj.Run, g *waveobj.TaskGroup) string {
	if g != nil {
		return g.OID
	}
	return run.ID
}

// finalFailedHold is the land's reason while a failed final stage holds it.
const finalFailedHold = "the final stage failed"

// finalHold is why the final stage keeps a run from landing: only passed and unverified land. A run with no dag
// had no final stage, and the lead's own work lands.
func finalHold(g *waveobj.TaskGroup) string {
	switch {
	case g == nil:
		return ""
	case g.Final == nil || !finalTerminal(g.Final.State):
		return "the final stage has not finished"
	case g.Final.State == FinalState_Failed:
		return finalFailedHold
	}
	return ""
}

// checkoutHold is why the project checkout cannot take the merge now: it is on another branch, stopped inside a
// git operation, has staged changes the merge commit would sweep in, has unstaged edits the merge would overwrite,
// or has an untracked file where the branch adds a different one. dirty is set when only uncommitted changes stand
// in the way. Those belong to another session or the human, so nothing of the engine's touches them: the land
// retries by itself once they are gone (retryHeldLands).
func checkoutHold(ctx context.Context, run *waveobj.Run) (reason string, dirty bool) {
	project, branch := run.ProjectPath, "wave/"+run.ID
	cur, err := git(ctx, project, "rev-parse", "--abbrev-ref", "HEAD")
	if err != nil {
		return "reading the checkout's branch: " + err.Error(), false
	}
	if cur != run.BaseBranch {
		return fmt.Sprintf("the checkout is on %s, not %s", cur, run.BaseBranch), false
	}
	args := []string{"rev-parse"}
	for _, op := range inProgressOps {
		args = append(args, "--git-path", op.path)
	}
	out, err := git(ctx, project, args...)
	if err != nil {
		return "reading the checkout's git state: " + err.Error(), false
	}
	for i, p := range strings.Split(out, "\n") {
		p = strings.TrimSpace(p)
		if !filepath.IsAbs(p) {
			p = filepath.Join(project, p)
		}
		if _, err := os.Stat(p); err == nil && i < len(inProgressOps) {
			return "the checkout is stopped mid-operation: " + inProgressOps[i].what, false
		}
	}
	clean, err := IndexClean(ctx, project)
	if err != nil {
		return err.Error(), false
	}
	if !clean {
		return "the checkout has staged changes", true
	}
	overlap, err := unstagedOverlap(ctx, project, branch)
	if err != nil {
		return err.Error(), false
	}
	if len(overlap) > 0 {
		return "the checkout has unstaged edits to files the run changes: " + strings.Join(overlap, ", "), true
	}
	_, differs, err := untrackedCopies(ctx, project, branch)
	if err != nil {
		return err.Error(), false
	}
	if differs != "" {
		return untrackedDiffersReason(differs), true
	}
	return "", false
}

// unstagedOverlap names the checkout's unstaged edits to files the run's branch changes, which git merge refuses
// to overwrite only after the re-run of Check and Verify. Edits to other files stay: git merges past them.
func unstagedOverlap(ctx context.Context, project, branch string) ([]string, error) {
	edited, err := git(ctx, project, "diff", "--name-only", "--no-renames", "-z")
	if err != nil {
		return nil, fmt.Errorf("listing the checkout's unstaged edits: %w", err)
	}
	if edited == "" {
		return nil, nil
	}
	base, err := git(ctx, project, "merge-base", "HEAD", branch)
	if err != nil {
		return nil, fmt.Errorf("finding where the run's branch forked: %w", err)
	}
	changed, err := git(ctx, project, "diff", "--name-only", "--no-renames", "-z", base, branch)
	if err != nil {
		return nil, fmt.Errorf("listing what the run changes: %w", err)
	}
	theirs := strings.Split(changed, "\x00")
	var overlap []string
	for _, p := range strings.Split(edited, "\x00") {
		if p != "" && slices.Contains(theirs, p) {
			overlap = append(overlap, p)
		}
	}
	return overlap, nil
}

// reverifyHold checks what the final stage never saw before the run lands: the lead's wrap-up commits after it,
// and the base's commits since the run forked. It merges the base into the landing tree without committing, runs
// Check, then Verify scoped to what differs from the verified commit, and puts the tree back. A docs-only wrap-up
// on an unmoved base skips Check, which cannot scope itself and would re-run whole for Markdown; Verify still runs.
// checkedBase is the base commit the run was checked against, so the land notes only base commits that arrived
// after it.
func reverifyHold(ctx context.Context, b *branchLand) (reason, checkedBase, note string) {
	run, g := b.run, b.g
	if g == nil || (g.Check == "" && g.Verify == "") {
		return "", "", ""
	}
	head, err := WorktreeHeadCommit(ctx, run.ProjectPath, run.ID)
	if err != nil {
		return "reading the run's branch: " + err.Error(), "", ""
	}
	base, err := git(ctx, run.ProjectPath, "rev-parse", run.BaseBranch)
	if err != nil {
		return "reading " + run.BaseBranch + ": " + err.Error(), "", ""
	}
	verified := ""
	if g.Final != nil {
		verified = g.Final.Commit
	}
	_, ancestorErr := git(ctx, run.ProjectPath, "merge-base", "--is-ancestor", base, head)
	baseMoved := ancestorErr != nil
	if head == verified && !baseMoved {
		return "", base, ""
	}
	if err := checkLandingTree(ctx, run); err != nil {
		return b.rerun + "it cannot be checked again: " + err.Error(), "", ""
	}
	// a merge someone left open would be checked as if it were the run's, and the land would remove the tree with it
	inMerge, err := mergeHeadExists(ctx, run.LandPath)
	if err != nil {
		return "reading whether the landing tree " + run.LandPath + " is stopped mid-merge: " + err.Error(), "", ""
	}
	if inMerge {
		return midMergeHold(run), "", ""
	}
	if baseMoved {
		if _, err := git(ctx, run.LandPath, "merge", "--no-commit", "--no-ff", base); err != nil {
			return "checking " + b.what + " merged with " + run.BaseBranch + " in its landing tree: " + mergeRefusal(ctx, run.LandPath, run.BaseBranch, err), "", ""
		}
		defer func() {
			if _, err := git(context.Background(), run.LandPath, "merge", "--abort"); err != nil {
				log.Printf("run %s: putting the landing tree back after the land's check: %v", run.ID, err)
			}
		}()
	}
	env := changedFilesEnv(ctx, run.LandPath, verified, "", run.ID+"-land")
	skipCheck := !baseMoved && verified != "" && onlyMarkdown(ctx, run.ProjectPath, verified, head)
	for _, c := range []struct {
		name, cmd string
		env       []string
	}{{PlanCmd_Check, g.Check, nil}, {PlanCmd_Verify, g.Verify, env}} {
		if c.cmd == "" || (c.name == PlanCmd_Check && skipCheck) {
			continue
		}
		cmdCtx := withRunCmdOwner(ctx, run.ID, c.name, "")
		if _, err := runPlanCommand(cmdCtx, run.LandPath, c.cmd, c.env, VerifyTimeout, nil); err != nil {
			// the final stage let this through as unverified; holding here would leave no way to land
			if c.name == PlanCmd_Check && baseCheckFailed(g) {
				note = sharedCheckFailure(g, b.what+" merged with "+run.BaseBranch, failureDetail(err))
				continue
			}
			if planCommandKilled(err) {
				return fmt.Sprintf("%s%s `%s` did not finish on %s merged with %s (%s); %s runs it again", b.rerun, c.name, c.cmd, b.what, run.BaseBranch, failureDetail(err), b.retry), "", ""
			}
			return fmt.Sprintf("%s%s `%s` failed on %s merged with %s (%s)", b.rerun, c.name, c.cmd, b.what, run.BaseBranch, failureDetail(err)), "", ""
		}
	}
	return "", base, note
}

// onlyMarkdown reports whether every path that differs between from and to is a Markdown file. A listing that
// fails is not, so the caller checks in full.
func onlyMarkdown(ctx context.Context, dir, from, to string) bool {
	out, err := git(ctx, dir, "diff", "--name-only", "--no-renames", from, to)
	if err != nil {
		log.Printf("listing the paths changed between %s and %s in %s: %v", from, to, dir, err)
		return false
	}
	for _, p := range strings.Split(out, "\n") {
		if p = strings.TrimSpace(p); p != "" && !strings.EqualFold(filepath.Ext(p), ".md") {
			return false
		}
	}
	return true
}

// clearUntrackedCopies removes an untracked file in the checkout that is a version of one the branch adds: the
// lead wrote its spec or plan there before submit, or adopted it from there, and the engine committed that file
// on the branch, which may since have revised it. git would refuse to overwrite it. One the run never held is
// the human's, and holds the land.
func clearUntrackedCopies(ctx context.Context, project, branch string) string {
	copies, differs, err := untrackedCopies(ctx, project, branch)
	if err != nil {
		return err.Error()
	}
	if differs != "" {
		return untrackedDiffersReason(differs)
	}
	for _, full := range copies {
		if err := os.Remove(full); err != nil {
			return "removing an untracked copy of what the run adds: " + err.Error()
		}
	}
	return ""
}

func untrackedDiffersReason(path string) string {
	return fmt.Sprintf("an untracked %s in the checkout differs from the one the run adds", path)
}

// untrackedCopies lists, as full paths, the untracked files in the checkout that are versions of ones the branch
// adds, or names the first that is not instead. It changes nothing.
func untrackedCopies(ctx context.Context, project, branch string) (copies []string, differs string, err error) {
	// git names what the branch adds from the repo root, which a project in a subfolder of its repo is not
	top, err := git(ctx, project, "rev-parse", "--show-toplevel")
	if err != nil {
		return nil, "", fmt.Errorf("finding the checkout's repo root: %w", err)
	}
	base, err := git(ctx, top, "merge-base", "HEAD", branch)
	if err != nil {
		return nil, "", fmt.Errorf("finding where the run's branch forked: %w", err)
	}
	added, err := git(ctx, top, "diff", "--name-only", "--no-renames", "--diff-filter=A", "-z", base, branch)
	if err != nil {
		return nil, "", fmt.Errorf("listing what the run adds: %w", err)
	}
	for _, p := range strings.Split(added, "\x00") {
		if p == "" {
			continue
		}
		full := filepath.Join(top, filepath.FromSlash(p))
		if info, err := os.Stat(full); err != nil || !info.Mode().IsRegular() {
			continue
		}
		if _, err := git(ctx, top, "ls-files", "--error-unmatch", "--", p); err == nil {
			continue // tracked: git merges it or refuses on its own
		}
		// hash-object applies the checkout's filters, so a CRLF copy of an LF file still reads as the same
		theirs, err := git(ctx, top, "rev-parse", branch+":"+p)
		if err != nil {
			return nil, "", fmt.Errorf("reading %s on the run's branch: %w", p, err)
		}
		mine, err := git(ctx, top, "hash-object", "--", p)
		if err != nil {
			return nil, "", fmt.Errorf("reading the untracked %s: %w", p, err)
		}
		if mine != theirs {
			held, err := runHeld(ctx, top, base, branch, p, mine)
			if err != nil {
				return nil, "", err
			}
			if !held {
				return nil, p, nil
			}
		}
		copies = append(copies, full)
	}
	return copies, "", nil
}

// runHeld reports whether blob is a version of p the run's branch has held since base: in its history, or at a
// tip its reflog records, which keeps the docs snapshot a resubmit after a failed plan review amended away (run
// dca34385 revised the spec it adopted, and its land held on the untracked original).
func runHeld(ctx context.Context, top, base, branch, p, blob string) (bool, error) {
	raw := []string{"log", "--raw", "-m", "--no-abbrev", "--no-renames", "--format="}
	for _, args := range [][]string{
		slices.Concat(raw, []string{base + ".." + branch, "--", p}),
		slices.Concat(raw, []string{"--walk-reflogs", branch, "--", p}),
	} {
		out, err := git(ctx, top, args...)
		if err != nil {
			return false, fmt.Errorf("listing the versions of %s the run's branch held: %w", p, err)
		}
		// a raw line is ":<old mode> <new mode> <old blob> <new blob> <status>\t<path>"
		for _, line := range strings.Split(out, "\n") {
			meta, _, _ := strings.Cut(line, "\t")
			if f := strings.Fields(meta); len(f) == 5 && f[3] == blob {
				return true, nil
			}
		}
	}
	return false, nil
}

// LandConflicts names the files the land of a branch-landed run would conflict in, sorted, while its lead can
// still fix them: the land itself runs after the lead's complete has closed its tab. git merge-tree merges the
// two commits in memory, so neither the checkout nor the landing tree is touched. A run that lands in the
// checkout, or started on a detached HEAD, has no land to predict.
func LandConflicts(ctx context.Context, run *waveobj.Run) ([]string, error) {
	if run.LandPath == "" || run.BaseBranch == "" {
		return nil, nil
	}
	cmd := gitexe.Command(ctx, "-C", run.ProjectPath, "merge-tree", "--write-tree", "--name-only", "--no-messages", "-z", run.BaseBranch, "wave/"+run.ID)
	out, err := cmd.Output()
	if err == nil {
		return nil, nil
	}
	var exit *exec.ExitError
	if !errors.As(err, &exit) {
		return nil, fmt.Errorf("predicting the land of wave/%s into %s: %w", run.ID, run.BaseBranch, err)
	}
	fields := strings.Split(string(out), "\x00")
	// exit 1 is a conflict only with the merged tree's id first; a bad ref also exits 1, with nothing on stdout
	if exit.ExitCode() != 1 || !objectID.MatchString(fields[0]) {
		return nil, fmt.Errorf("predicting the land of wave/%s into %s: %w: %s", run.ID, run.BaseBranch, err, strings.TrimSpace(string(exit.Stderr)))
	}
	var files []string
	for _, p := range fields[1:] {
		if p != "" {
			files = append(files, p)
		}
	}
	slices.Sort(files)
	return slices.Compact(files), nil
}

// mergeHeadExists reports whether tree is stopped inside a merge: MERGE_HEAD exists.
func mergeHeadExists(ctx context.Context, tree string) (bool, error) {
	return gitAsk(ctx, tree, "rev-parse", "-q", "--verify", "MERGE_HEAD")
}

// conflictedFiles lists the paths a stopped merge left unmerged in tree. The diff filter reads the index, so it does
// not depend on the language git prints its messages in.
func conflictedFiles(ctx context.Context, tree string) ([]string, error) {
	out, err := git(ctx, tree, "diff", "--name-only", "--diff-filter=U")
	if err != nil {
		return nil, err
	}
	var files []string
	for _, line := range strings.Split(out, "\n") {
		if line = strings.TrimSpace(line); line != "" {
			files = append(files, line)
		}
	}
	return files, nil
}

// objectID is a git object id, sha1 or sha256.
var objectID = regexp.MustCompile(`^[0-9a-f]{40}([0-9a-f]{24})?$`)

// mergeRefusal says why git would not make the merge. A conflict is aborted, so the checkout is left with no
// merge state; a refusal to overwrite uncommitted edits never started one, and the edits are untouched.
func mergeRefusal(ctx context.Context, project, base string, merr error) string {
	// the context may be what killed the merge, and the undo must still run
	ctx, cancel := cleanupContext(ctx)
	defer cancel()
	if conflicted, err := conflictedFiles(ctx, project); err == nil && len(conflicted) > 0 {
		files := strings.Join(conflicted, ", ")
		if err := undoMerge(ctx, project); err != nil {
			return fmt.Sprintf("the merge conflicts with %s in %s, and aborting it failed: %v", base, files, err)
		}
		return fmt.Sprintf("the merge conflicts with %s in %s; it was aborted", base, files)
	}
	// refused at its commit (a commit-msg or pre-merge-commit hook, signing, a killed git): no conflict, but the
	// checkout is left mid-merge with the run's change staged, and every later land holds on it
	inMerge, err := mergeHeadExists(ctx, project)
	if err != nil {
		return fmt.Sprintf("git refused the merge: %v; reading whether it left the checkout mid-merge failed: %v", merr, err)
	}
	if inMerge {
		if err := undoMerge(ctx, project); err != nil {
			return fmt.Sprintf("git refused the merge: %v; aborting it failed: %v", merr, err)
		}
		return fmt.Sprintf("git refused the merge, which was aborted: %v", merr)
	}
	var files []string
	for _, line := range strings.Split(merr.Error(), "\n") {
		if strings.HasPrefix(line, "\t") {
			files = append(files, strings.TrimSpace(line))
		}
	}
	if len(files) > 0 {
		return "git refused the merge because it would overwrite uncommitted changes in the checkout: " + strings.Join(files, ", ")
	}
	return "git refused the merge: " + merr.Error()
}

// planTitleSuffix ends the H1 of a plan written from the writing-plans template; a commit subject names the
// change, not the plan.
const planTitleSuffix = " Implementation Plan"

// changeTitle is a dag title as a commit subject names it, without planTitleSuffix.
func changeTitle(title string) string {
	return strings.TrimSpace(strings.TrimSuffix(strings.TrimSpace(title), planTitleSuffix))
}

// landTitle is the merge commit's subject: the plan's title, else a planless run's one commit subject, else the
// goal's first line, as a conventional subject typed from the branch's own commit subjects.
func landTitle(run *waveobj.Run, g *waveobj.TaskGroup, subjects []string) string {
	if g != nil {
		if title := changeTitle(g.Title); title != "" {
			return conventionalTitle(title, subjects)
		}
	}
	// a quick run's goal is its brief ("Edit only README.md. ..."), while its one commit names the change
	if g == nil && len(subjects) == 1 && strings.TrimSpace(subjects[0]) != "" {
		return conventionalTitle(strings.TrimSpace(subjects[0]), subjects)
	}
	if goal, _, _ := strings.Cut(strings.TrimSpace(run.Goal), "\n"); strings.TrimSpace(goal) != "" {
		return conventionalTitle(strings.TrimSpace(goal), subjects)
	}
	return conventionalTitle("Land run "+run.ID, subjects)
}

// landedTitle is the subject the land committed. The branch is gone by then, so landTitle could no longer type it.
func landedTitle(ctx context.Context, run *waveobj.Run, g *waveobj.TaskGroup, commit string) string {
	if commit != "" {
		if s, err := git(ctx, run.ProjectPath, "log", "-1", "--format=%s", commit); err == nil && s != "" {
			return s
		}
	}
	return landTitle(run, g, nil)
}

// branchSubjects are the subjects of the commits branch adds over base, merges left out.
func branchSubjects(ctx context.Context, project, base, branch string) []string {
	out, err := git(ctx, project, "log", "--no-merges", "--format=%s", base+".."+branch)
	if err != nil {
		log.Printf("reading the subjects of %s: %v", branch, err)
		return nil
	}
	return strings.Split(out, "\n")
}

// conventionalSubjectRe matches a conventional-commit subject's "type(scope)!: " head.
var conventionalSubjectRe = regexp.MustCompile(`^([a-z]+)(?:\(([^()\s]+)\))?!?: \S`)

// conventionalTypes ranks the types by what a reader of the log most needs to know: a commit gathering a
// feature and its fixes is a feature.
var conventionalTypes = []string{"feat", "fix", "perf", "refactor", "test", "docs", "build", "ci", "style", "chore"}

// fallbackType types a commit whose gathered subjects name no known type.
const fallbackType = "chore"

// conventionalTitle makes title a conventional subject, cut to jarvis.MaxCommitSubjectLen: a one-line goal can
// run to a thousand characters. A title that already is one is kept; otherwise the prefix comes from
// conventionalPrefix.
func conventionalTitle(title string, subjects []string) string {
	if conventionalSubjectRe.MatchString(title) {
		return landSubject(title, jarvis.MaxCommitSubjectLen)
	}
	prefix := conventionalPrefix(subjects)
	return prefix + landSubject(title, jarvis.MaxCommitSubjectLen-len([]rune(prefix)))
}

// conventionalPrefix is the "type(scope): " of the highest-ranked type among subjects, with the scope its
// subjects use most; a tie names none, since the change spans them. The engine's plan commits say nothing about
// what the run built, so they type nothing.
func conventionalPrefix(subjects []string) string {
	type head struct{ typ, scope string }
	var heads []head
	rank := len(conventionalTypes)
	for _, s := range subjects {
		s = strings.TrimSpace(s)
		if strings.HasPrefix(s, snapshotSubjectPrefix) {
			continue
		}
		m := conventionalSubjectRe.FindStringSubmatch(s)
		if m == nil {
			continue
		}
		if i := slices.Index(conventionalTypes, m[1]); i >= 0 {
			heads = append(heads, head{m[1], m[2]})
			rank = min(rank, i)
		}
	}
	if rank == len(conventionalTypes) {
		return fallbackType + ": "
	}
	typ := conventionalTypes[rank]
	counts := map[string]int{}
	for _, h := range heads {
		if h.typ == typ && h.scope != "" {
			counts[h.scope]++
		}
	}
	scope, top := "", 0
	for s, n := range counts {
		switch {
		case n > top:
			scope, top = s, n
		case n == top:
			scope = ""
		}
	}
	if scope == "" {
		return typ + ": "
	}
	return typ + "(" + scope + "): "
}

// absPathToken is a word that is an absolute path (a drive, a share, root or home); trailing punctuation belongs
// to the sentence around it.
var absPathToken = regexp.MustCompile(`^([A-Za-z]:[\\/]|\\\\|/|~/)(.*?)([.,;:)]*)$`)

var sentenceEnd = regexp.MustCompile(`[.?!]\s`)

// landSubject makes one line of text a merge subject: absolute paths shrink to their base name, the text stops at
// its first sentence, and a subject over limit runes is cut at a word, so it never ends inside a path.
func landSubject(s string, limit int) string {
	words := strings.Fields(s)
	for i, w := range words {
		m := absPathToken.FindStringSubmatch(w)
		if m == nil {
			continue
		}
		p := strings.TrimRight(m[1]+m[2], `\/`)
		if base := p[strings.LastIndexAny(p, `\/`)+1:]; base != "" {
			words[i] = base + m[3]
		}
	}
	s = strings.Join(words, " ")
	if loc := sentenceEnd.FindStringIndex(s); loc != nil {
		s = strings.TrimSuffix(s[:loc[0]+1], ".")
	}
	r := []rune(s)
	if len(r) <= limit {
		return s
	}
	head := string(r[:limit])
	if i := strings.LastIndex(head, " "); i > 0 {
		return strings.TrimRight(head[:i], ",;: ") + "…"
	}
	return clipRunes(s, limit)
}

// movedBaseNote is set when the base branch took commits the land's check did not see: all of them when nothing
// was checked, else those after the base commit the check merged. The run's own commits are excluded, should any
// reach the base.
func movedBaseNote(ctx context.Context, run *waveobj.Run, pre, checkedBase string) string {
	from := run.BaseCommit
	if checkedBase != "" {
		from = checkedBase
	}
	if from == "" {
		return ""
	}
	out, err := git(ctx, run.ProjectPath, "rev-list", "--count", pre, "^"+from, "^wave/"+run.ID)
	if err != nil {
		log.Printf("run %s: counting the base's new commits: %v", run.ID, err)
		return ""
	}
	n, err := strconv.Atoi(out)
	if err != nil || n == 0 {
		return ""
	}
	commits := "commits that"
	if n == 1 {
		commits = "commit that"
	}
	return fmt.Sprintf("merged onto %d %s landed on %s during the run; the combination was not verified", n, commits, run.BaseBranch)
}
