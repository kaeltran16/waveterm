// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package jarvis

import (
	"context"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
	"github.com/wavetermdev/waveterm/pkg/wshrpc"
	"github.com/wavetermdev/waveterm/pkg/wstore"
)

const agentStartTs = int64(5000)

// agentSeed is one agent's tab as the list finds it. Its process runs since agentStartTs unless proc says otherwise.
type agentSeed struct {
	harness  string // "" for a plain terminal
	cwd      string
	tabMeta  waveobj.MetaMapType
	proc     string
	statuses []baseds.AgentStatusData
	perms    []agentask.PendingPermission
	ask      *agentask.PendingAsk
}

// seedAgents stores the agents and answers for their processes, and returns each one's tab and block oref.
func seedAgents(t *testing.T, seeds ...agentSeed) (tabs, blocks []string) {
	t.Helper()
	ctx := context.Background()
	procs := map[string]*blockcontroller.BlockControllerRuntimeStatus{}
	origStatus, origPerms, origAsks := controllerStatusFn, agentask.GlobalPermissions, agentask.GlobalRegistry
	controllerStatusFn = func(blockId string) *blockcontroller.BlockControllerRuntimeStatus { return procs[blockId] }
	agentask.GlobalPermissions, agentask.GlobalRegistry = agentask.MakePermissionRegistry(), agentask.MakeRegistry()
	t.Cleanup(func() {
		controllerStatusFn, agentask.GlobalPermissions, agentask.GlobalRegistry = origStatus, origPerms, origAsks
	})
	for _, s := range seeds {
		tabId, blockId := uuid.NewString(), uuid.NewString()
		tabORef := waveobj.MakeORef(waveobj.OType_Tab, tabId).String()
		blockORef := waveobj.MakeORef(waveobj.OType_Block, blockId).String()
		meta := waveobj.MetaMapType{waveobj.MetaKey_SessionAgent: s.harness}
		for k, v := range s.tabMeta {
			meta[k] = v
		}
		for _, obj := range []waveobj.WaveObj{
			&waveobj.Tab{OID: tabId, Name: "a", BlockIds: []string{blockId}, Meta: meta},
			&waveobj.Block{OID: blockId, ParentORef: tabORef, Meta: waveobj.MetaMapType{waveobj.MetaKey_CmdCwd: s.cwd}},
		} {
			if err := wstore.DBInsert(ctx, obj); err != nil {
				t.Fatal(err)
			}
		}
		t.Cleanup(func() {
			wstore.DBDelete(ctx, waveobj.OType_Tab, tabId)
			wstore.DBDelete(ctx, waveobj.OType_Block, blockId)
		})
		proc := s.proc
		if proc == "" {
			proc = blockcontroller.Status_Running
		}
		procs[blockId] = &blockcontroller.BlockControllerRuntimeStatus{ShellProcStatus: proc, ShellProcStartTs: agentStartTs}
		for _, st := range s.statuses {
			reportStatus(blockORef, st)
		}
		for _, p := range s.perms {
			agentask.GlobalPermissions.Raise(blockORef, p)
		}
		if s.ask != nil {
			agentask.GlobalRegistry.Set(blockORef, *s.ask)
		}
		tabs, blocks = append(tabs, tabORef), append(blocks, blockORef)
	}
	return tabs, blocks
}

func reportStatus(blockORef string, st baseds.AgentStatusData) {
	st.ORef = blockORef
	wps.Broker.Publish(wps.WaveEvent{Event: wps.Event_AgentStatus, Scopes: []string{blockORef}, Persist: 1, Data: st})
}

func gatherItems(t *testing.T) []wshrpc.AttentionItem {
	t.Helper()
	items, err := GatherAttentionFromLedger(context.Background(), nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	return items
}

func itemKinds(items []wshrpc.AttentionItem) string {
	kinds := make([]string, 0, len(items))
	for _, it := range items {
		kinds = append(kinds, it.Kind)
	}
	return strings.Join(kinds, " ")
}

func requests(ts int64, toolAndInput ...string) []agentask.PendingPermission {
	var out []agentask.PendingPermission
	for i := 0; i < len(toolAndInput); i += 2 {
		out = append(out, agentask.PendingPermission{PermId: "p", ToolName: toolAndInput[i], ToolInput: toolAndInput[i+1], Ts: ts + int64(i)})
	}
	return out
}

func reports(state string, ts int64) []baseds.AgentStatusData {
	return []baseds.AgentStatusData{{State: state, Agent: "claude", Ts: ts}}
}

func TestAnAgentGivesOneItem(t *testing.T) {
	withTempClaudeConfig(t, `{}`) // trusts no folder
	dir := t.TempDir()
	bash := requests(6000, "Bash", `{"command":"ls"}`)
	yours := &agentask.PendingAsk{AskId: "1", Ts: 6000, Questions: question("Which way?")}
	leads := &agentask.PendingAsk{AskId: "1", Ts: 6000, Questions: question("Which way?"), Owner: agentask.AskOwner_Lead}
	for _, c := range []struct {
		name string
		seed agentSeed
		want string
	}{
		{"an ask beats a permission request and a dialog", agentSeed{harness: "claude", ask: yours, perms: bash, statuses: reports("waiting", 7000)}, AttentionAsk},
		{"an ask its lead holds gives nothing, whatever else waits", agentSeed{harness: "claude", ask: leads, perms: bash, statuses: reports("waiting", 7000)}, ""},
		{"a permission request beats trust", agentSeed{harness: "claude", perms: bash}, AttentionAgentPermission},
		{"a permission request beats a dialog", agentSeed{harness: "claude", perms: bash, statuses: reports("waiting", 7000)}, AttentionAgentPermission},
		{"a subagent's request while other tools report working", agentSeed{harness: "claude", perms: bash, statuses: reports("working", 7000)}, AttentionAgentPermission},
		{"a claude typed into a plain terminal", agentSeed{perms: bash, statuses: reports("working", 7000)}, AttentionAgentPermission},
		{"the question dialog's own request is the question's", agentSeed{harness: "claude", perms: requests(6000, "AskUserQuestion", `{}`), statuses: reports("asking", 6000)}, ""},
		{"trust beats a dialog the last process left", agentSeed{harness: "claude", statuses: reports("waiting", agentStartTs-1)}, AttentionAgentTrust},
		{"nothing reported at all", agentSeed{harness: "claude"}, AttentionAgentTrust},
		{"pi has no trust prompt", agentSeed{harness: "pi"}, ""},
		{"waiting with nothing on record", agentSeed{harness: "claude", statuses: reports("waiting", 7000)}, AttentionAgentDialog},
		{"asking with nothing on record", agentSeed{harness: "pi", statuses: reports("asking", 7000)}, AttentionAgentDialog},
		{"working", agentSeed{harness: "claude", statuses: reports("working", 7000)}, ""},
		{"idle", agentSeed{harness: "claude", statuses: reports("idle", 7000)}, ""},
		{"a dead process with a request", agentSeed{harness: "claude", proc: blockcontroller.Status_Done, perms: bash, statuses: reports("waiting", 7000)}, ""},
		{"a request the last process left, once its agent runs again", agentSeed{harness: "claude", perms: requests(agentStartTs-1, "Bash", `{}`), statuses: reports("idle", 7000)}, ""},
		{"a dead process that never reported", agentSeed{harness: "claude", proc: blockcontroller.Status_Done}, ""},
	} {
		t.Run(c.name, func(t *testing.T) {
			c.seed.cwd = dir
			seedAgents(t, c.seed)
			if got := itemKinds(gatherItems(t)); got != c.want {
				t.Errorf("kinds = %q, want %q", got, c.want)
			}
		})
	}
}

func TestAgentItemsSayWhatIsAsked(t *testing.T) {
	withTempClaudeConfig(t, `{}`)
	dir := t.TempDir()
	at := func(perms []agentask.PendingPermission) agentSeed {
		return agentSeed{harness: "claude", cwd: dir, statuses: reports("waiting", 9000), perms: perms}
	}
	inDir := strings.ReplaceAll(filepath.Join(dir, "cmd", "main.go"), `\`, `\\`)
	tabs, blocks := seedAgents(t,
		// the oldest of two is the one on screen
		at(requests(6100, "Bash", `{"command":"git commit \\\n  -m x"}`, "Write", `{}`)),
		at(requests(6200, "Edit", `{"file_path":"`+inDir+`"}`)),
		at(requests(6300, "ExitPlanMode", `{"plan":"# x"}`)),
		at(requests(6400, "WebFetch", `not json`)),
		at(nil),
		agentSeed{harness: "claude", cwd: dir},
	)
	const paused = "The agent is paused until you answer."
	want := []wshrpc.AttentionItem{
		{Kind: AttentionAgentTrust, Key: "trust:" + blocks[5], ORef: tabs[5], Source: "agent", Action: "Open", WaitingSince: agentStartTs,
			Text: "Claude asks whether you trust this folder", Why: dir + " is not trusted yet, so the agent starts nothing until you answer in its terminal."},
		{Kind: AttentionAgentPermission, Key: "permission:" + blocks[0], ORef: tabs[0], Source: "agent", Action: "Answer", WaitingSince: 6100,
			Text: `Allow this command? git commit \ -m x`, Why: paused},
		{Kind: AttentionAgentPermission, Key: "permission:" + blocks[1], ORef: tabs[1], Source: "agent", Action: "Answer", WaitingSince: 6200,
			Text: "Allow an edit to cmd/main.go?", Why: paused},
		{Kind: AttentionAgentPermission, Key: "permission:" + blocks[2], ORef: tabs[2], Source: "agent", Action: "Answer", WaitingSince: 6300,
			Text: "Approve this plan?", Why: paused},
		{Kind: AttentionAgentPermission, Key: "permission:" + blocks[3], ORef: tabs[3], Source: "agent", Action: "Answer", WaitingSince: 6400,
			Text: "Allow WebFetch?", Why: paused},
		{Kind: AttentionAgentDialog, Key: "dialog:" + blocks[4], ORef: tabs[4], Source: "agent", Action: "Open", WaitingSince: 9000,
			Text: "Waiting at a prompt in its terminal", Why: paused},
	}
	got := gatherItems(t)
	if len(got) != len(want) {
		t.Fatalf("items = %+v, want %d", got, len(want))
	}
	for i := range want {
		if !reflect.DeepEqual(got[i], want[i]) {
			t.Errorf("item %d\n got %+v\nwant %+v", i, got[i], want[i])
		}
	}
}

// a run's worker at a prompt names its channel, run and initiative as its question would, and its tab too
func TestAnAgentItemNamesItsRunAndItsTab(t *testing.T) {
	ctx := context.Background()
	ch, err := wstore.CreateChannel(ctx, "agent-items", "/p")
	if err != nil {
		t.Fatal(err)
	}
	runId := uuid.NewString()
	tabs, _ := seedAgents(t, agentSeed{harness: "claude", perms: requests(6000, "Bash", `{"command":"ls"}`), tabMeta: waveobj.MetaMapType{
		wstore.MetaKey_JarvisRunORef: "run:" + runId, wstore.MetaKey_JarvisChannelORef: "channel:" + ch.OID}})
	run := waveobj.Run{ID: runId, Goal: "fix the parser", Mode: RunMode_Quick, Status: RunStatus_Executing,
		EffortRef: &waveobj.RunEffortRef{EffortOID: "e-1", ChunkLabel: "parser"},
		Phases:    []waveobj.RunPhase{{Kind: PhaseKind_Execute, State: PhaseState_Running, WorkerOrefs: []string{tabs[0]}}}}
	if err := wstore.AppendRun(ctx, ch.OID, run); err != nil {
		t.Fatal(err)
	}
	items, err := GatherAttentionFromLedger(ctx, []*waveobj.Channel{ch}, map[string][]*waveobj.Run{ch.OID: {&run}})
	if err != nil {
		t.Fatal(err)
	}
	if len(items) != 1 {
		t.Fatalf("items = %+v, want the permission request", items)
	}
	it := items[0]
	if it.Kind != AttentionAgentPermission || it.ORef != tabs[0] || it.ChannelId != ch.OID || it.ChannelName != "agent-items" || it.RunId != runId ||
		it.Source != "fix the parser" || it.EffortOID != "e-1" || it.ChunkLabel != "parser" || it.Why != "Its worker is paused until you answer." {
		t.Errorf("item = %+v", it)
	}
}

// Arc answers a prompt by typing into it, and Claude reports nothing until the tool ends
func TestAnAnsweredPromptStopsWaiting(t *testing.T) {
	perm := requests(6000, "Bash", `{"command":"ls"}`)
	perm[0].Choices = []string{"Yes", "No"}
	_, blocks := seedAgents(t, agentSeed{harness: "claude", statuses: reports("waiting", 7000), perms: perm})
	t.Cleanup(agentask.SetSendInputForTest(func(string, []byte) error { return nil }))
	if err := agentask.DeliverPermission(blocks[0], "p", 0); err != nil {
		t.Fatal(err)
	}
	if items := gatherItems(t); len(items) != 0 {
		t.Errorf("items = %+v, want none once the prompt is answered", items)
	}
}

func TestTheTrustItemFollowsClaudesConfig(t *testing.T) {
	dir := newTrustRepo(t)
	entry := func(accepted string) string {
		return `{"projects": {"` + normalizeClaudePath(dir) + `": {"hasTrustDialogAccepted": ` + accepted + `}}}`
	}
	path := withTempClaudeConfig(t, `{}`)
	write := func(config string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(config), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	_, blocks := seedAgents(t, agentSeed{harness: "claude", cwd: dir})
	for _, c := range []struct{ name, config, want string }{
		{"refused", entry("false"), AttentionAgentTrust},
		{"accepted", entry("true"), ""},
		{"no entry", `{}`, AttentionAgentTrust},
		{"unreadable", `{"projects": {`, ""},
	} {
		write(c.config)
		if got := itemKinds(gatherItems(t)); got != c.want {
			t.Errorf("%s: kinds = %q, want %q", c.name, got, c.want)
		}
	}
	if err := os.Remove(path); err != nil {
		t.Fatal(err)
	}
	if got := itemKinds(gatherItems(t)); got != "" {
		t.Errorf("no config: kinds = %q, want none", got)
	}

	write(`{}`)
	reportStatus(blocks[0], baseds.AgentStatusData{State: baseds.AgentState_Working, Agent: "claude", Ts: agentStartTs + 1})
	claudeConfigPath = func() (string, error) {
		t.Error("the config was read with every agent heard from")
		return path, nil
	}
	if got := itemKinds(gatherItems(t)); got != "" {
		t.Errorf("after a report: kinds = %q, want none", got)
	}
}

func TestClaudeStartOf(t *testing.T) {
	trusted, untrusted := t.TempDir(), t.TempDir()
	withTempClaudeConfig(t, `{"projects": {"`+normalizeClaudePath(trusted)+`": {"hasTrustDialogAccepted": true}}}`)
	justStarted, settled := agentStartTs+1000, agentStartTs+ClaudeStartWindowMs+1
	for _, c := range []struct {
		name    string
		seed    agentSeed
		stream  bool
		now     int64
		want    string
		wantDir string
	}{
		{"at the trust prompt in a folder claude does not trust", agentSeed{harness: "claude", cwd: untrusted}, false, settled, ClaudeStart_Trust, untrusted},
		{"still at the trust prompt after the last process reported", agentSeed{harness: "claude", cwd: untrusted, statuses: reports("idle", agentStartTs-1)}, false, justStarted, ClaudeStart_Trust, untrusted},
		{"starting in a trusted folder", agentSeed{harness: "claude", cwd: trusted}, false, justStarted, ClaudeStart_Starting, ""},
		{"silent past the start window: idle at a prompt nobody typed into", agentSeed{harness: "claude", cwd: trusted}, false, settled, ClaudeStart_Up, ""},
		{"reported since its process started", agentSeed{harness: "claude", cwd: untrusted, statuses: reports("working", agentStartTs+500)}, false, justStarted, ClaudeStart_Up, ""},
		{"its mod holds the stream", agentSeed{harness: "claude", cwd: untrusted}, true, justStarted, ClaudeStart_Up, ""},
		{"a plain terminal", agentSeed{cwd: untrusted}, false, justStarted, ClaudeStart_Up, ""},
		{"a process that is not running", agentSeed{harness: "claude", cwd: untrusted, proc: blockcontroller.Status_Done}, false, justStarted, ClaudeStart_Up, ""},
	} {
		t.Run(c.name, func(t *testing.T) {
			tabs, blocks := seedAgents(t, c.seed)
			tab, err := wstore.DBMustGet[*waveobj.Tab](context.Background(), strings.TrimPrefix(tabs[0], "tab:"))
			if err != nil {
				t.Fatal(err)
			}
			got, dir, err := ClaudeStartOf(context.Background(), tab, strings.TrimPrefix(blocks[0], "block:"), c.stream, c.now)
			if err != nil {
				t.Fatal(err)
			}
			if got != c.want || dir != c.wantDir {
				t.Errorf("start = %q %q, want %q %q", got, dir, c.want, c.wantDir)
			}
		})
	}
}
