package jarvis

import (
	"context"
	"slices"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

// dagWithStatus builds the minimal dag group for attention tests. Status strings mirror
// orchestrate.DagStatus_* (jarvis cannot import orchestrate — it is the engine's client).
func dagWithStatus(status string) *waveobj.TaskGroup {
	return &waveobj.TaskGroup{
		ID:        "dag-1",
		RunID:     "run-1",
		ChannelId: "ch-1",
		Title:     "ship auth",
		Status:    status,
		Tasks: []waveobj.TaskNode{
			{ID: "t-0", Label: "a", State: "done"},
			{ID: "t-1", Label: "b", State: "done"},
		},
		UpdatedTs: 1000,
	}
}

// A dag stored as awaiting-review held a task gate, which no longer exists: the engine recomputes its status at
// the next tick, and nothing asks the human to approve it in the meantime.
func TestBuildAttentionRaisesNothingForAStoredGatedDag(t *testing.T) {
	in := AttentionInput{
		Channels: []AttentionChannel{{OID: "ch-1", Name: "proj", Runs: []*waveobj.Run{{ID: "run-1", Goal: "ship auth", Status: "executing"}}}},
		Dags:     []*waveobj.TaskGroup{dagWithStatus("awaiting-review")},
	}
	if out := BuildAttention(in); len(out) != 0 {
		t.Fatalf("want no attention item, got %+v", out)
	}
}

func TestBuildAttentionDagBlocked(t *testing.T) {
	in := AttentionInput{Dags: []*waveobj.TaskGroup{dagWithStatus("blocked")}}
	out := BuildAttention(in)
	for _, it := range out {
		if it.Kind == AttentionDagBlocked {
			return
		}
	}
	t.Fatalf("dag-blocked attention item missing: %+v", out)
}

func blockedItem(t *testing.T, g *waveobj.TaskGroup) wshrpc.AttentionItem {
	t.Helper()
	for _, it := range BuildAttention(AttentionInput{Dags: []*waveobj.TaskGroup{g}}) {
		if it.Kind == AttentionDagBlocked {
			return it
		}
	}
	t.Fatalf("dag-blocked attention item missing")
	return wshrpc.AttentionItem{}
}

// a blocked merge is not a failure: the row must say what to resolve and how to continue
func TestBuildAttentionNamesABlockedMerge(t *testing.T) {
	g := dagWithStatus("blocked")
	g.Tasks = []waveobj.TaskNode{{ID: "t-0", Label: "a", State: "done"}, {ID: "t-3", Label: "store layer", State: "blocked-merge"}}
	it := blockedItem(t, g)
	if strings.Contains(it.Text, "consecutive failures") || !strings.Contains(it.Text, "store layer") || !strings.Contains(it.Text, "blocked") {
		t.Fatalf("text = %q", it.Text)
	}
	if !strings.Contains(it.Why, "dag merge t-3 --continue") {
		t.Fatalf("why = %q, want the continue command", it.Why)
	}
}

func TestBuildAttentionNamesARefusedMerge(t *testing.T) {
	g := dagWithStatus("blocked")
	g.Tasks = []waveobj.TaskNode{{ID: "t-3", Label: "store layer", State: "blocked-merge", MergeError: "untracked file would be overwritten\nmore"}}
	if it := blockedItem(t, g); !strings.Contains(it.Text, "untracked file would be overwritten") || strings.Contains(it.Text, "\n") {
		t.Fatalf("text = %q, want the refusal's first line", it.Text)
	}
}

func TestBuildAttentionNamesAFailedVerify(t *testing.T) {
	g := dagWithStatus("blocked")
	g.Tasks = []waveobj.TaskNode{{ID: "t-2", Label: "api", State: "verify-failed"}}
	if it := blockedItem(t, g); !strings.Contains(it.Text, "Verify failed") || !strings.Contains(it.Text, "api") {
		t.Fatalf("text = %q", it.Text)
	}
}

func TestBuildAttentionKeepsTheFailureCountForFailedTasks(t *testing.T) {
	g := dagWithStatus("blocked")
	g.Failures = 3
	g.Tasks = []waveobj.TaskNode{{ID: "t-1", Label: "b", State: "failed"}}
	if it := blockedItem(t, g); it.Text != "3 consecutive failures — decide retry/skip." {
		t.Fatalf("text = %q", it.Text)
	}
}

// leadRun is the orchestrator run dagWithStatus's dag belongs to, with its lead in tab:lead.
func leadRun(down *waveobj.RunLeadDown) *waveobj.Run {
	return &waveobj.Run{
		ID: "run-1", Goal: "ship auth", Title: "Ship auth", Mode: RunMode_Orchestrator, Status: RunStatus_Executing,
		DagORef: "dag-1", SessionId: "s-1", Runtime: "claude", LeadDown: down,
		Phases: []waveobj.RunPhase{{Kind: PhaseKind_Orchestrate, State: PhaseState_Running, WorkerOrefs: []string{"tab:lead"}}},
	}
}

// stoppedQuickRun is a quick run whose worker exited before completing its phase.
func stoppedQuickRun() *waveobj.Run {
	return &waveobj.Run{
		ID: "run-q", Goal: "fix the toast\nand its test", Mode: RunMode_Quick, Status: RunStatus_Blocked,
		SessionId: "s-q", Runtime: "claude",
		Phases: []waveobj.RunPhase{
			{Kind: PhaseKind_Plan, State: PhaseState_Done},
			{Kind: PhaseKind_Execute, State: PhaseState_Failed, DoneTs: 600, WorkerOrefs: []string{"tab:q"}},
		},
	}
}

func attentionFor(dag *waveobj.TaskGroup, runs ...*waveobj.Run) AttentionInput {
	in := AttentionInput{Channels: []AttentionChannel{{OID: "ch-1", Name: "proj", Runs: runs}}}
	if dag != nil {
		in.Dags = []*waveobj.TaskGroup{dag}
	}
	return in
}

// withAsk adds a question raised by the agent in tabORef.
func withAsk(in AttentionInput, tabORef, owner string) AttentionInput {
	const oref = "block:asker"
	in.PendingAsks = map[string]agentask.PendingAsk{oref: {AskId: "1", Ts: 50, Questions: question("Which way?"), Owner: owner}}
	in.AskChannel = map[string]string{oref: "ch-1"}
	in.AskWorkerORef = map[string]string{oref: tabORef}
	return in
}

func itemKeys(items []wshrpc.AttentionItem) string {
	keys := make([]string, 0, len(items))
	for _, it := range items {
		keys = append(keys, it.Key)
	}
	return strings.Join(keys, " ")
}

func TestABlockedDagWaitsBehindItsLeadsOwnQuestion(t *testing.T) {
	task := &waveobj.Run{ID: "run-t", Status: RunStatus_Executing, DagORef: "dag-1", TaskId: "t-1",
		Phases: []waveobj.RunPhase{{Kind: PhaseKind_Execute, State: PhaseState_Running, WorkerOrefs: []string{"tab:task"}}}}
	blocked := attentionFor(dagWithStatus("blocked"), leadRun(nil), task)
	for _, c := range []struct {
		name string
		in   AttentionInput
		want string
	}{
		{"the lead asks", withAsk(blocked, "tab:lead", ""), "ask:block:asker"},
		{"the question was answered", blocked, "dag-blocked:dag-1"},
		{"a task worker asks", withAsk(blocked, "tab:task", agentask.AskOwner_User), "dag-blocked:dag-1 ask:block:asker"},
	} {
		if got := itemKeys(BuildAttention(c.in)); got != c.want {
			t.Errorf("%s: items = %q, want %q", c.name, got, c.want)
		}
	}
}

// Hub lists only what this list holds, so a lead's run that reads blocked, by itself or through its dag, must have an
// item here, which says so when the lead has it.
func TestEveryBlockedLeadRunHasAnItem(t *testing.T) {
	failed := func(r *waveobj.Run, dagORef string) *waveobj.Run {
		next, err := FailPhase(*r, 0, 600)
		if err != nil {
			t.Fatal(err)
		}
		next.DagORef = dagORef
		return &next
	}
	exited := &waveobj.RunLeadDown{Ts: 900, State: "exited"}
	for name, c := range map[string]struct {
		in      AttentionInput
		leadHas bool
	}{
		"its lead exited before a plan":                 {attentionFor(nil, failed(leadRun(nil), "")), false},
		"its lead exited before a plan, and is down":    {attentionFor(nil, failed(leadRun(exited), "")), false},
		"its lead was gone with nothing left to run":    {attentionFor(dagWithStatus("running"), failed(leadRun(exited), "dag-1")), false},
		"its dag is blocked":                            {attentionFor(dagWithStatus("blocked"), leadRun(nil)), true},
		"its dag is blocked and its lead is down":       {attentionFor(dagWithStatus("blocked"), leadRun(exited)), false},
		"its dag is blocked and its lead asks the user": {withAsk(attentionFor(dagWithStatus("blocked"), leadRun(nil)), "tab:lead", ""), false},
	} {
		items := BuildAttention(c.in)
		i := slices.IndexFunc(items, func(it wshrpc.AttentionItem) bool { return it.RunId == "run-1" })
		if i < 0 || items[i].LeadHas != c.leadHas {
			t.Errorf("%s: items = %+v, want one of the run's with leadhas %v", name, items, c.leadHas)
		}
	}
}

func TestABlockedDagIsTheLeadsUntilItIsDownOrForwardsIt(t *testing.T) {
	forward := func(taskID, askID string) waveobj.RunEvent {
		return tallyEvent(t, waveobj.RunEventKindTaskForwarded, 300, map[string]any{"taskid": taskID, "askid": askID})
	}
	later := func(kind string) waveobj.RunEvent { return tallyEvent(t, kind, 400, map[string]any{"taskid": "t-3"}) }
	for _, way := range []struct {
		name     string
		task     waveobj.TaskNode
		failures int
	}{
		{"conflict", waveobj.TaskNode{ID: "t-3", State: "blocked-merge"}, 1},
		{"refused merge", waveobj.TaskNode{ID: "t-3", State: "blocked-merge", MergeError: "untracked file would be overwritten"}, 1},
		{"failed Verify", waveobj.TaskNode{ID: "t-3", State: "verify-failed"}, 1},
		{"failed review", waveobj.TaskNode{ID: "t-3", State: "review-failed"}, 1},
		{"failed task", waveobj.TaskNode{ID: "t-3", State: "failed", LastFailureKind: "setup"}, 1},
		{"failure limit", waveobj.TaskNode{ID: "t-3", State: "failed"}, 3},
		{"stalled", waveobj.TaskNode{ID: "t-3", State: "stalled"}, 1},
	} {
		for _, c := range []struct {
			name    string
			down    *waveobj.RunLeadDown
			events  []waveobj.RunEvent
			leadHas bool
		}{
			{"lead up", nil, nil, true},
			{"lead down", &waveobj.RunLeadDown{Ts: 900, State: "exited"}, nil, false},
			{"lead returning", &waveobj.RunLeadDown{Ts: 900, State: "exited", Returning: true}, nil, false},
			{"forwarded", nil, []waveobj.RunEvent{forward("t-3", "")}, false},
			{"another task forwarded", nil, []waveobj.RunEvent{forward("t-9", "")}, true},
			{"its worker's question forwarded", nil, []waveobj.RunEvent{forward("t-3", "ask-1")}, true},
			{"a new Verify failure after the forward", nil, []waveobj.RunEvent{later(waveobj.RunEventKindTaskVerifyFailed), forward("t-3", "")}, true},
			{"a new merge after the forward", nil, []waveobj.RunEvent{later(waveobj.RunEventKindTaskMergeStarted), forward("t-3", "")}, true},
		} {
			g := dagWithStatus("blocked")
			g.Tasks, g.Failures = []waveobj.TaskNode{way.task}, way.failures
			in := attentionFor(g, leadRun(c.down))
			in.DagEvents = map[string][]waveobj.RunEvent{"dag-1": c.events}
			checkWhoHasTheDag(t, way.name+", "+c.name, in, c.leadHas)
		}
	}
}

// checkWhoHasTheDag checks the blocked dag's item, and that its text has a command, or tells the human to retry or
// skip, only when the lead does not have it.
func checkWhoHasTheDag(t *testing.T, name string, in AttentionInput, leadHas bool) {
	t.Helper()
	got := itemsOfKind(BuildAttention(in), AttentionDagBlocked)
	if len(got) != 1 {
		t.Fatalf("%s: items = %+v, want the blocked dag", name, got)
	}
	byHand := strings.Contains(got[0].Why, "`wsh ") || strings.Contains(got[0].Why, "until you retry or skip")
	if got[0].LeadHas != leadHas || byHand == leadHas {
		t.Errorf("%s: leadhas = %v, text %q, why %q", name, got[0].LeadHas, got[0].Text, got[0].Why)
	}
}

func TestAFailedFinalStageIsTheLeadsUntilItIsDown(t *testing.T) {
	for _, killed := range []bool{false, true} {
		g := dagWithStatus("blocked")
		g.Final = &waveobj.FinalStage{State: "failed", Round: 1, Killed: killed, Detail: "Final failed (exit 1)"}
		checkWhoHasTheDag(t, "lead up", attentionFor(g, leadRun(nil)), true)
		checkWhoHasTheDag(t, "lead down", attentionFor(g, leadRun(&waveobj.RunLeadDown{Ts: 900, State: "exited"})), false)
	}
}

// the lead handed over one of two failures: the item is yours and names that one, not the one the lead keeps
func TestABlockedDagNamesTheForwardedFailure(t *testing.T) {
	g := dagWithStatus("blocked")
	g.Tasks = []waveobj.TaskNode{{ID: "t-1", State: "review-failed"}, {ID: "t-2", Label: "the parser", State: "failed"}}
	in := attentionFor(g, leadRun(nil))
	in.DagEvents = map[string][]waveobj.RunEvent{"dag-1": {tallyEvent(t, waveobj.RunEventKindTaskForwarded, 300, map[string]any{"taskid": "t-2"})}}
	got := itemsOfKind(BuildAttention(in), AttentionDagBlocked)
	if len(got) != 1 || got[0].LeadHas || got[0].TaskId != "t-2" || !got[0].Retry || got[0].Text != "the parser failed" {
		t.Fatalf("items = %+v, want t-2's failure as yours", got)
	}
}

// the forward is only a run event, so the gather has to read it for the blocked dag
func TestGatherAttentionReadsAForwardedLanding(t *testing.T) {
	ctx := context.Background()
	ch, run, g := "ch-"+uuid.NewString(), leadRun(nil), dagWithStatus("blocked")
	run.ID, g.OID = uuid.NewString(), uuid.NewString()
	run.DagORef, g.ID, g.RunID, g.ChannelId = g.OID, g.OID, run.ID, ch
	g.Tasks = []waveobj.TaskNode{{ID: "t-3", State: "blocked-merge"}}
	if err := wstore.DBInsert(ctx, g); err != nil {
		t.Fatal(err)
	}
	leadHas := func() bool {
		t.Helper()
		items, err := GatherAttentionFromLedger(ctx, []*waveobj.Channel{{OID: ch, Name: "proj"}}, map[string][]*waveobj.Run{ch: {run}})
		if err != nil {
			t.Fatal(err)
		}
		blocked := itemsOfKind(items, AttentionDagBlocked)
		if len(blocked) != 1 {
			t.Fatalf("items = %+v, want the blocked dag", items)
		}
		return blocked[0].LeadHas
	}
	if !leadHas() {
		t.Fatal("the lead was woken for the conflict and has not forwarded it")
	}
	if _, err := wstore.AppendRunEvent(ctx, ch, run.ID, waveobj.RunEventKindTaskForwarded, nil, map[string]any{"taskid": "t-3", "note": "yours"}); err != nil {
		t.Fatal(err)
	}
	if leadHas() {
		t.Fatal("a forwarded conflict still reads as the lead's")
	}
}

func TestRunStoppedSaysWhoStoppedAndTheWayBack(t *testing.T) {
	lead := func(state string) *waveobj.Run { return leadRun(&waveobj.RunLeadDown{Ts: 900, State: state}) }
	// a lead that exits before its plan is submitted has no dag to relaunch it for
	planning := stoppedQuickRun()
	planning.Mode = RunMode_Orchestrator
	planning.LeadDown = &waveobj.RunLeadDown{Ts: 700, State: "exited"}
	noSession := stoppedQuickRun()
	noSession.SessionId = ""
	noResume := stoppedQuickRun()
	noResume.Runtime = "codex"
	inTree := stoppedQuickRun()
	inTree.LandPath = "/p/.waveterm/worktrees/run-q"
	const inCheckout = "Its changes so far are still in the project checkout."
	for _, c := range []struct {
		name, text, action, why string
		run                     *waveobj.Run
		since                   int64
		phaseIdx                int
	}{
		{"lead exited", "lead exited", "Relaunch lead", "2 of 2 tasks done.", lead("exited"), 900, 0},
		{"lead silent", "lead not responding", "Relaunch lead", "2 of 2 tasks done.", lead("silent"), 900, 0},
		{"lead not started", "lead failed to start", "Relaunch lead", "2 of 2 tasks done.", lead("notstarted"), 900, 0},
		{"lead before its plan", "lead exited", "Resume", inCheckout, planning, 700, 1},
		{"quick worker", "worker exited", "Resume", inCheckout, stoppedQuickRun(), 600, 1},
		{"quick worker in its own tree", "worker exited", "Resume", "still in /p/.waveterm/worktrees/run-q.", inTree, 600, 1},
		{"no session", "worker exited", "Open", inCheckout, noSession, 600, 1},
		{"a runtime that cannot resume", "worker exited", "Open", inCheckout, noResume, 600, 1},
	} {
		items := BuildAttention(attentionFor(dagWithStatus("running"), c.run))
		if len(items) != 1 {
			t.Errorf("%s: items = %+v, want one", c.name, items)
			continue
		}
		it := items[0]
		if it.Kind != AttentionRunStopped || it.Key != "run-stopped:"+c.run.ID || it.RunId != c.run.ID || it.ChannelId != "ch-1" || it.ChannelName != "proj" {
			t.Errorf("%s: wrong item %+v", c.name, it)
		}
		if it.Text != c.text || it.Action != c.action || it.WaitingSince != c.since || it.PhaseIdx != c.phaseIdx || !strings.Contains(it.Why, c.why) {
			t.Errorf("%s: text %q, action %q, since %d, phase %d, why %q", c.name, it.Text, it.Action, it.WaitingSince, it.PhaseIdx, it.Why)
		}
	}
}

func TestRunStoppedIsRaisedOnlyForARunSomeoneMustBringBack(t *testing.T) {
	down := &waveobj.RunLeadDown{Ts: 900, State: "exited"}
	with := func(r *waveobj.Run, edit func(*waveobj.Run)) *waveobj.Run { edit(r); return r }
	for name, run := range map[string]*waveobj.Run{
		"returning lead": leadRun(&waveobj.RunLeadDown{Ts: 900, State: "exited", Returning: true}),
		"live lead":      leadRun(nil),
		"done":           with(leadRun(down), func(r *waveobj.Run) { r.Status = RunStatus_Done }),
		"cancelled":      with(stoppedQuickRun(), func(r *waveobj.Run) { r.Status = RunStatus_Cancelled }),
		"task run":       with(stoppedQuickRun(), func(r *waveobj.Run) { r.TaskId = "t-1" }),
		"stage role":     with(stoppedQuickRun(), func(r *waveobj.Run) { r.StageRole = UsageRole_Verifier }),
		"blocked phase":  with(stoppedQuickRun(), func(r *waveobj.Run) { r.Phases[1].State = PhaseState_Blocked }),
		// its dag's item says what stopped; its lead is up
		"a lead's failed phase": with(leadRun(nil), func(r *waveobj.Run) { r.Status, r.Phases[0].State = RunStatus_Blocked, PhaseState_Failed }),
	} {
		if items := BuildAttention(attentionFor(nil, run)); len(items) != 0 {
			t.Errorf("%s: items = %+v, want none", name, items)
		}
	}
}

// the lead stopped after its dag blocked, and is still the first move: the pair takes the older one's place
func TestAStoppedLeadIsListedBeforeItsBlockedDag(t *testing.T) {
	older, newer := heldRun("r-old", "older", 500), heldRun("r-new", "newer", 1500)
	in := attentionFor(dagWithStatus("blocked"), older, newer, leadRun(&waveobj.RunLeadDown{Ts: 2000, State: "exited"}))
	want := "run-land-held:r-old run-stopped:run-1 dag-blocked:dag-1 run-land-held:r-new"
	if got := itemKeys(BuildAttention(in)); got != want {
		t.Fatalf("items = %q, want %q", got, want)
	}
}
