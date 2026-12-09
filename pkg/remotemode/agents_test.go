// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package remotemode

import (
	"bufio"
	"context"
	"errors"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/wps"
)

// agentsTestTyped records what was typed into the agents' terminals, one entry per write.
type agentsTestTyped struct {
	mu     sync.Mutex
	blocks []string
	writes []string
}

func (r *agentsTestTyped) get() ([]string, []string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	return slices.Clone(r.blocks), slices.Clone(r.writes)
}

// agentsTestTail is a scripted TranscriptHook: it sends its backlog, then waits for the stream to end;
// exited closes when the last call returns.
type agentsTestTail struct {
	backlog []string
	calls   chan string
	exited  chan struct{}
}

func agentsTestRecordInput(t *testing.T) *agentsTestTyped {
	t.Helper()
	rec := &agentsTestTyped{}
	prev := remoteSendInput
	write := func(blockId string, data []byte) error {
		rec.mu.Lock()
		defer rec.mu.Unlock()
		rec.blocks = append(rec.blocks, blockId)
		rec.writes = append(rec.writes, string(data))
		return nil
	}
	remoteSendInput = func(blockId string, in *blockcontroller.BlockInputUnion) error {
		return write(blockId, in.InputData)
	}
	// a permission answer is typed by agentask
	t.Cleanup(agentask.SetSendInputForTest(write))
	t.Cleanup(func() { remoteSendInput = prev })
	return rec
}

// agentsTestRaise records a permission request on tab's terminal, as claude's PermissionRequest hook does.
func agentsTestRaise(tab, permid, tool, input string) {
	agentask.GlobalPermissions.Raise(liveTestORef(tab), agentask.PendingPermission{
		PermId: permid, BlockId: "blk-" + tab, ToolName: tool, ToolInput: input,
		Choices: agentask.PermissionChoices(tool, true), Ts: liveTestTs + 5,
	})
}

func agentsTestScriptTail(t *testing.T, backlog ...string) *agentsTestTail {
	t.Helper()
	tail := &agentsTestTail{backlog: backlog, calls: make(chan string, 4), exited: make(chan struct{})}
	prev := TranscriptHook
	TranscriptHook = func(ctx context.Context, path string, _ int, send func([]string) error) error {
		defer close(tail.exited)
		tail.calls <- path
		if err := send(tail.backlog); err != nil {
			return err
		}
		<-ctx.Done()
		return nil
	}
	t.Cleanup(func() { TranscriptHook = prev })
	return tail
}

func agentsTestPoll(t *testing.T, d time.Duration) {
	t.Helper()
	prev := remoteStreamPoll
	remoteStreamPoll = d
	t.Cleanup(func() { remoteStreamPoll = prev })
}

func agentsTestWorking(tab string) Agent {
	a := liveTestClaude(tab)
	a.Status.State = baseds.AgentState_Working
	a.Status.Hook = baseds.AgentHook_PreToolUse
	a.Status.Detail = "running node build.mjs"
	return a
}

func agentsTestPermission(tab string) Agent {
	a := liveTestClaude(tab)
	a.Status.State = baseds.AgentState_Waiting
	a.Status.Hook = baseds.AgentHook_Notification
	a.Status.NotificationType = "permission_prompt"
	a.Status.Detail = "running ssh deploy@siem-236 'systemctl restart siem'"
	return a
}

func agentsTestInput(tab string) Agent {
	a := liveTestClaude(tab)
	a.Status.State = baseds.AgentState_Waiting
	a.Status.Hook = baseds.AgentHook_Notification
	a.Status.NotificationType = "idle_prompt"
	return a
}

func agentsTestAsking(tab string) Agent {
	a := liveTestClaude(tab)
	a.OpenAsk = true
	return a
}

const (
	agentsTestPaste = "\x1b[200~"
	agentsTestEnd   = "\x1b[201~"
)

func TestActionKeystrokes(t *testing.T) {
	const down, enter, esc = "\x1b[B", "\r", "\x1b"
	liveTestScript(t, liveTestClaude("tab-idle"), agentsTestWorking("tab-work"), agentsTestPermission("tab-perm"), agentsTestPermission("tab-plan"),
		agentsTestPermission("tab-no"), agentsTestPermission("tab-why"))
	for _, tab := range []string{"tab-perm", "tab-no", "tab-why"} {
		agentsTestRaise(tab, "p-"+tab, "Bash", `{"command":"git push"}`)
	}
	agentsTestRaise("tab-plan", "p-tab-plan", "ExitPlanMode", `{"plan":"# Plan"}`)
	cases := []struct {
		name string
		tab  string
		act  AgentAction
		want []string
	}{
		{"send multi-line", "tab-idle", AgentAction{Kind: ActionSend, Text: "first line\nsecond line"}, []string{agentsTestPaste + "first line\nsecond line" + agentsTestEnd, enter}},
		{"send mid-turn", "tab-work", AgentAction{Kind: ActionSend, Text: "also this"}, []string{agentsTestPaste + "also this" + agentsTestEnd, enter}},
		{"stop", "tab-work", AgentAction{Kind: ActionStop}, []string{esc}},
		{"approve picks Yes", "tab-perm", AgentAction{Kind: ActionApprove, PermId: "p-tab-perm"}, []string{enter}},
		{"approve on a plan picks its second option, manual edits", "tab-plan", AgentAction{Kind: ActionApprove, PermId: "p-tab-plan"}, []string{down, enter}},
		{"deny", "tab-no", AgentAction{Kind: ActionDeny, PermId: "p-tab-no"}, []string{esc}},
		{"deny with text", "tab-why", AgentAction{Kind: ActionDeny, PermId: "p-tab-why", Text: "use the staging host"}, []string{esc, agentsTestPaste + "use the staging host" + agentsTestEnd, enter}},
	}
	for _, c := range cases {
		rec := agentsTestRecordInput(t)
		if err := remoteAct(context.Background(), c.tab, c.act); err != nil {
			t.Errorf("%s: %v", c.name, err)
			continue
		}
		blocks, writes := rec.get()
		if !slices.Equal(writes, c.want) {
			t.Errorf("%s: typed %q, want %q", c.name, writes, c.want)
		}
		for _, b := range blocks {
			if b != "blk-"+c.tab {
				t.Errorf("%s: typed into block %q, want blk-%s", c.name, b, c.tab)
			}
		}
	}
}

func TestActionRefusedOutsideState(t *testing.T) {
	liveTestScript(t, liveTestClaude("tab-idle"), agentsTestWorking("tab-work"), agentsTestPermission("tab-perm"), agentsTestPermission("tab-two"),
		agentsTestPermission("tab-desk"), agentsTestInput("tab-input"), agentsTestAsking("tab-ask"), liveTestPi("tab-pi"))
	// the killed pi: its status still reads idle, and its terminal is back at the shell's prompt
	remoteRunsProgram = func(blockId string) bool { return blockId != "blk-tab-pi" }
	agentsTestRaise("tab-perm", "p-new", "Bash", `{"command":"git push"}`)
	agentsTestRaise("tab-two", "p-1", "Bash", `{"command":"ls"}`)
	agentsTestRaise("tab-two", "p-2", "Bash", `{"command":"rm -r build"}`)
	rec := agentsTestRecordInput(t)
	cases := []struct {
		tab string
		act AgentAction
	}{
		{"tab-work", AgentAction{Kind: ActionApprove, PermId: "p-new"}},
		{"tab-work", AgentAction{Kind: ActionDeny, PermId: "p-new"}},
		{"tab-perm", AgentAction{Kind: ActionSend, Text: "hi"}},
		// the prompt the phone shows was answered, and the agent is on its next one
		{"tab-perm", AgentAction{Kind: ActionApprove, PermId: "p-old"}},
		{"tab-perm", AgentAction{Kind: ActionDeny, PermId: "p-old", Text: "no"}},
		{"tab-two", AgentAction{Kind: ActionApprove, PermId: "p-1"}},
		{"tab-two", AgentAction{Kind: ActionDeny, PermId: "p-1", Text: "no"}},
		{"tab-desk", AgentAction{Kind: ActionApprove, PermId: "p-none"}},
		{"tab-desk", AgentAction{Kind: ActionSend, Text: "hi"}},
		{"tab-input", AgentAction{Kind: ActionSend, Text: "hi"}},
		{"tab-ask", AgentAction{Kind: ActionSend, Text: "hi"}},
		{"tab-idle", AgentAction{Kind: ActionStop}},
		{"tab-idle", AgentAction{Kind: ActionApprove, PermId: "p-new"}},
		{"tab-pi", AgentAction{Kind: ActionSend, Text: "rm -r build"}},
	}
	for _, c := range cases {
		if err := remoteAct(context.Background(), c.tab, c.act); !errors.Is(err, ErrWrongState) {
			t.Errorf("%s on %s = %v, want ErrWrongState", c.act.Kind, c.tab, err)
		}
	}
	if _, writes := rec.get(); len(writes) != 0 {
		t.Errorf("a refused action typed %q", writes)
	}
	if err := remoteAct(context.Background(), "tab-never", AgentAction{Kind: ActionStop}); !errors.Is(err, ErrExited) {
		t.Errorf("an action on a tab with no agent = %v, want ErrExited", err)
	}
}

// the agent reports nothing until the allowed call ends, and nothing at all after a rejection
func TestAnsweredPermissionStopsWaitingAtOnce(t *testing.T) {
	for kind, want := range map[string]string{ActionApprove: PhoneWorking, ActionDeny: PhoneIdle} {
		roster := liveTestScript(t, agentsTestPermission("tab-a"))
		agentsTestRecordInput(t)
		agentsTestRaise("tab-a", "p1", "Bash", `{"command":"git push"}`)
		if err := remoteAct(context.Background(), "tab-a", AgentAction{Kind: kind, PermId: "p1"}); err != nil {
			t.Fatalf("%s: %v", kind, err)
		}
		answered := liveTestList(t)[0]
		if answered.State != want || answered.Permission != nil {
			t.Errorf("after %s: state %q permission %+v, want %q and none", kind, answered.State, answered.Permission, want)
		}
		if kind != ActionApprove {
			continue
		}
		// the allowed command ends ten minutes on: the agent has been working since the answer
		report := agentsTestWorking("tab-a").Status
		report.Ts = answered.Since + 10*time.Minute.Milliseconds()
		NoteStatus(wps.WaveEvent{Event: wps.Event_AgentStatus, Data: report})
		roster.edit("tab-a", func(a *Agent) { a.Status = report })
		if got := liveTestList(t)[0]; got.State != PhoneWorking || got.Since != answered.Since {
			t.Errorf("once the command ended: state %q since %d, want working since %d", got.State, got.Since, answered.Since)
		}
	}
}

func TestPhoneAgentPermission(t *testing.T) {
	const command = "ssh deploy@siem-236 'systemctl restart siem'"
	cases := []struct {
		name        string
		tool, input string
		want        PermissionAsk
		line        string
	}{
		{"a command", "Bash", `{"command":"` + command + `","description":"restart"}`, PermissionAsk{Kind: "command", Tool: "Bash", Text: command}, "Wants to run: " + command},
		{"an edit shows no content", "Write", `{"file_path":"C:\\work\\siem\\pkg\\main.go","content":"secret"}`, PermissionAsk{Kind: "edit", Tool: "Write", Text: "pkg/main.go"}, "Wants to edit: pkg/main.go"},
		{"a file outside the working folder", "Edit", `{"file_path":"C:\\other\\a.go","old_string":"x"}`, PermissionAsk{Kind: "edit", Tool: "Edit", Text: `C:\other\a.go`}, `Wants to edit: C:\other\a.go`},
		{"a plan, whole", "ExitPlanMode", `{"plan":"# Plan\n\n1. Do it"}`, PermissionAsk{Kind: "plan", Tool: "ExitPlanMode", Text: "# Plan\n\n1. Do it"}, "Wants its plan approved"},
		{"any other tool", "WebFetch", `{"url":"https://x"}`, PermissionAsk{Kind: "tool", Tool: "WebFetch", Text: `{"url":"https://x"}`}, "Wants to use WebFetch"},
	}
	for _, c := range cases {
		a := agentsTestPermission("tab-a")
		a.Status.Cwd = `C:\work\siem`
		liveTestScript(t, a)
		agentsTestRaise("tab-a", "p1", c.tool, c.input)
		c.want.Id = "p1"
		got := liveTestList(t)[0]
		if got.State != PhonePermission || got.Permission == nil || *got.Permission != c.want || got.Line != c.line {
			t.Errorf("%s: %+v with %+v, want %+v and line %q", c.name, got, got.Permission, c.want, c.line)
		}
	}
}

func TestPermissionOnlyTheDeskCanAnswer(t *testing.T) {
	cases := []struct {
		name   string
		agent  Agent
		raised []string
		state  string
	}{
		{"no recorded request", agentsTestPermission("tab-a"), nil, PhonePermission},
		{"several at once", agentsTestPermission("tab-a"), []string{"Bash", "Edit"}, PhonePermission},
		// a subagent's call waits while the agent goes on reporting other tools
		{"raised behind a working status", agentsTestWorking("tab-a"), []string{"Bash", "Edit"}, PhonePermission},
		// claude raises one for its question dialog too, where Yes would pick the first answer
		{"a question's own request", agentsTestAsking("tab-a"), []string{"AskUserQuestion"}, PhoneAsking},
	}
	for _, c := range cases {
		liveTestScript(t, c.agent)
		for i, tool := range c.raised {
			agentsTestRaise("tab-a", string(rune('a'+i)), tool, `{}`)
		}
		got := liveTestList(t)[0]
		if got.State != c.state || got.Permission != nil {
			t.Errorf("%s: state %q permission %+v, want %q and none to answer", c.name, got.State, got.Permission, c.state)
		}
		if c.state == PhonePermission && got.Line != lineAnswerAtDesk {
			t.Errorf("%s: line %q, want %q", c.name, got.Line, lineAnswerAtDesk)
		}
	}
}

func agentsTestTranscript(t *testing.T, text string) string {
	t.Helper()
	path := filepath.Join(t.TempDir(), "session.jsonl")
	line := `{"type":"assistant","timestamp":"2026-11-03T10:00:00Z","message":{"content":[{"type":"text","text":` + text + `}]}}` + "\n"
	if err := os.WriteFile(path, []byte(line), 0o644); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestPhoneAgentLine(t *testing.T) {
	answer := agentsTestTranscript(t, `"\n\nDeployed to staging.\nThe smoke tests pass."`)
	idle := liveTestClaude("tab-a")
	idle.TranscriptPath = answer
	input := agentsTestInput("tab-a")
	input.TranscriptPath = answer
	cases := []struct {
		name string
		a    Agent
		want string
	}{
		{"working", agentsTestWorking("tab-a"), "Running node build.mjs"},
		{"idle", idle, "Deployed to staging."},
		{"input", input, "Deployed to staging."},
		{"idle with no transcript", liveTestClaude("tab-a"), ""},
		{"asking", agentsTestAsking("tab-a"), "Asking a question"},
	}
	liveTestScript(t)
	for _, c := range cases {
		if got := phoneAgent(c.a).Line; got != c.want {
			t.Errorf("%s: Line = %q, want %q", c.name, got, c.want)
		}
	}
	a := agentsTestWorking("tab-a")
	a.Project = "waveterm"
	want := PhoneAgent{Tab: "tab-a", Name: "agent tab-a", Project: "waveterm", Runtime: "claude", State: PhoneWorking, Since: liveTestTs, Line: "Running node build.mjs", ORef: liveTestORef("tab-a")}
	if got := phoneAgent(a); got != want {
		t.Errorf("phoneAgent = %+v, want %+v", got, want)
	}
}

// agentsTestSink records what a stream sent.
type agentsTestSink struct {
	agents chan PhoneAgent
	lines  chan []string
	cuts   chan bool
}

func agentsTestNewSink() *agentsTestSink {
	return &agentsTestSink{agents: make(chan PhoneAgent, 16), lines: make(chan []string, 16), cuts: make(chan bool, 16)}
}

func (s *agentsTestSink) Agent(a PhoneAgent) error { s.agents <- a; return nil }
func (s *agentsTestSink) Lines(l []string, cut bool) error {
	s.lines <- l
	s.cuts <- cut
	return nil
}

func agentsTestRecv[T any](t *testing.T, ch <-chan T, what string) T {
	t.Helper()
	select {
	case v := <-ch:
		return v
	case <-time.After(remoteTestTimeout):
		t.Fatalf("no %s arrived", what)
		panic("unreachable")
	}
}

func TestStreamSendsAgentLinesAndChanges(t *testing.T) {
	a := liveTestClaude("tab-a")
	a.TranscriptPath = "C:/t/session.jsonl"
	roster := liveTestScript(t, a)
	agentsTestPoll(t, 20*time.Millisecond)
	tail := agentsTestScriptTail(t, `{"type":"user"}`)
	sink := agentsTestNewSink()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- remoteStream(ctx, "tab-a", sink) }()

	if got := agentsTestRecv(t, sink.agents, "agent"); got.State != PhoneIdle {
		t.Errorf("first agent state %q, want idle", got.State)
	}
	if got := agentsTestRecv(t, tail.calls, "tail call"); got != a.TranscriptPath {
		t.Errorf("tailed %q, want %q", got, a.TranscriptPath)
	}
	if got := agentsTestRecv(t, sink.lines, "lines"); !slices.Equal(got, []string{`{"type":"user"}`}) {
		t.Errorf("lines %q", got)
	}
	roster.edit("tab-a", func(a *Agent) {
		a.Status.State = baseds.AgentState_Working
		a.Status.Detail = "reading main.go"
	})
	if got := agentsTestRecv(t, sink.agents, "changed agent"); got.State != PhoneWorking || got.Line != "Reading main.go" {
		t.Errorf("changed agent = %+v, want working, Reading main.go", got)
	}
	for _, permid := range []string{"p1", "p2"} {
		// one request gives way to the next between two polls, on the same status
		agentask.GlobalPermissions.RetireUpTo(liveTestORef("tab-a"), liveTestTs+5)
		agentsTestRaise("tab-a", permid, "Bash", `{"command":"ls"}`)
		if got := agentsTestRecv(t, sink.agents, "agent with a permission"); got.Permission == nil || got.Permission.Id != permid {
			t.Errorf("agent after request %s = %+v", permid, got)
		}
	}
	select {
	case extra := <-sink.agents:
		t.Errorf("an unchanged agent was sent again: %+v", extra)
	case <-time.After(100 * time.Millisecond):
	}
	cancel()
	if err := agentsTestRecv(t, done, "stream end"); err != nil {
		t.Errorf("a cancelled stream = %v, want nil", err)
	}
	agentsTestRecv(t, tail.exited, "tail exit")
}

// a backlog as long as the tail asked for may have left the transcript's start out; what is appended later has not
func TestStreamSaysWhenItsBacklogIsCut(t *testing.T) {
	a := liveTestClaude("tab-a")
	a.TranscriptPath = "C:/t/session.jsonl"
	liveTestScript(t, a)
	prev := TranscriptHook
	t.Cleanup(func() { TranscriptHook = prev })
	for _, tc := range []struct {
		name string
		file int
		want bool
	}{
		{"one line past the tail", transcriptTailLines + 1, true},
		{"far past the tail", 10 * transcriptTailLines, true},
		{"exactly the tail", transcriptTailLines, false},
		{"shorter", transcriptTailLines - 1, false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			// like the server, the hook sends at most the tail asked for, ending on the file's last line
			TranscriptHook = func(ctx context.Context, _ string, tail int, send func([]string) error) error {
				n := min(tc.file, tail)
				backlog := make([]string, n)
				for i := range backlog {
					backlog[i] = strconv.Itoa(tc.file - n + i)
				}
				send(backlog)
				send(make([]string, tail))
				<-ctx.Done()
				return nil
			}
			sink := agentsTestNewSink()
			ctx, cancel := context.WithCancel(context.Background())
			done := make(chan error, 1)
			go func() { done <- remoteStream(ctx, "tab-a", sink) }()
			lines := agentsTestRecv(t, sink.lines, "backlog")
			if got := agentsTestRecv(t, sink.cuts, "backlog cut"); got != tc.want {
				t.Errorf("the backlog's cut = %v, want %v", got, tc.want)
			}
			wantLen := min(tc.file, transcriptTailLines)
			if len(lines) != wantLen || lines[wantLen-1] != strconv.Itoa(tc.file-1) {
				t.Errorf("backlog = %d lines ending %q, want the file's last %d", len(lines), lines[max(len(lines)-1, 0):], wantLen)
			}
			agentsTestRecv(t, sink.lines, "appended lines")
			if agentsTestRecv(t, sink.cuts, "appended cut") {
				t.Error("appended lines were called cut")
			}
			cancel()
			agentsTestRecv(t, done, "stream end")
		})
	}
}

// a new session (/clear, pi's /new) moves the transcript path: the stream ends without a reason, so the phone
// reconnects and the new file's backlog replaces the old session's lines
func TestStreamEndsWhenTheSessionChanges(t *testing.T) {
	a := liveTestClaude("tab-a")
	a.TranscriptPath = "C:/t/old.jsonl"
	roster := liveTestScript(t, a)
	agentsTestPoll(t, 20*time.Millisecond)
	tail := agentsTestScriptTail(t)
	sink := agentsTestNewSink()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	done := make(chan error, 1)
	go func() { done <- remoteStream(ctx, "tab-a", sink) }()
	agentsTestRecv(t, tail.calls, "tail call")

	roster.edit("tab-a", func(a *Agent) { a.TranscriptPath = "C:/t/new.jsonl" })
	if err := agentsTestRecv(t, done, "stream end"); err != nil {
		t.Errorf("stream = %v, want nil so the phone reconnects", err)
	}
	agentsTestRecv(t, tail.exited, "tail exit")
	select {
	case path := <-tail.calls:
		t.Errorf("tailed %q in the ended stream", path)
	default:
	}
}

func TestStreamWithoutTranscriptWaits(t *testing.T) {
	liveTestScript(t, liveTestClaude("tab-a"))
	agentsTestPoll(t, 20*time.Millisecond)
	tail := agentsTestScriptTail(t)
	sink := agentsTestNewSink()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- remoteStream(ctx, "tab-a", sink) }()
	agentsTestRecv(t, sink.agents, "agent")
	select {
	case err := <-done:
		t.Fatalf("a stream with no transcript path ended early: %v", err)
	case path := <-tail.calls:
		t.Fatalf("a stream with no transcript path tailed %q", path)
	case <-time.After(100 * time.Millisecond):
	}
	cancel()
	if err := agentsTestRecv(t, done, "stream end"); err != nil {
		t.Errorf("a cancelled stream = %v, want nil", err)
	}
}

// an unreadable transcript's tail returns at once with no lines: the stream sends one empty snapshot and stays
// open, without starting the tail again on each poll
func TestStreamSendsOneEmptySnapshotWhenTheTailFails(t *testing.T) {
	a := liveTestClaude("tab-a")
	a.TranscriptPath = "C:/t/session.jsonl"
	liveTestScript(t, a)
	const poll = 20 * time.Millisecond
	agentsTestPoll(t, poll)
	calls := make(chan string, 4)
	prev := TranscriptHook
	TranscriptHook = func(_ context.Context, path string, _ int, _ func([]string) error) error {
		calls <- path
		return errors.New("access is denied")
	}
	t.Cleanup(func() { TranscriptHook = prev })
	sink := agentsTestNewSink()
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan error, 1)
	go func() { done <- remoteStream(ctx, "tab-a", sink) }()

	agentsTestRecv(t, sink.agents, "agent")
	agentsTestRecv(t, calls, "tail call")
	if got := agentsTestRecv(t, sink.lines, "lines"); len(got) != 0 {
		t.Errorf("lines %q, want an empty snapshot", got)
	}
	select {
	case err := <-done:
		t.Fatalf("the stream ended with its tail: %v", err)
	case path := <-calls:
		t.Fatalf("the failed tail was started again on %q", path)
	case l := <-sink.lines:
		t.Fatalf("a second snapshot was sent: %q", l)
	case <-time.After(10 * poll):
	}
	cancel()
	if err := agentsTestRecv(t, done, "stream end"); err != nil {
		t.Errorf("a cancelled stream = %v, want nil", err)
	}
}

func TestStreamEndsWhenAgentExits(t *testing.T) {
	a := liveTestClaude("tab-a")
	a.TranscriptPath = "C:/t/session.jsonl"
	roster := liveTestScript(t, a)
	prevGrace := liveAwayGraceMs
	liveAwayGraceMs = 0
	t.Cleanup(func() { liveAwayGraceMs = prevGrace })
	const poll = 100 * time.Millisecond
	agentsTestPoll(t, poll)
	tail := agentsTestScriptTail(t)
	sink := agentsTestNewSink()
	done := make(chan error, 1)
	go func() { done <- remoteStream(context.Background(), "tab-a", sink) }()
	agentsTestRecv(t, sink.agents, "agent")
	agentsTestRecv(t, tail.calls, "tail call")

	roster.set()
	start := time.Now()
	err := agentsTestRecv(t, done, "stream end")
	if !errors.Is(err, ErrExited) {
		t.Fatalf("stream = %v, want ErrExited", err)
	}
	if took := time.Since(start); took > 5*poll {
		t.Errorf("the stream took %v to see the agent exit, want about one poll (%v)", took, poll)
	}
	agentsTestRecv(t, tail.exited, "tail exit")
}

func TestOffEndsStreams(t *testing.T) {
	_, port, token := remoteTestAccessEnv(t)
	a := liveTestClaude("tab-a")
	a.TranscriptPath = "C:/t/session.jsonl"
	liveTestScript(t, a)
	if _, err := On(); err != nil {
		t.Fatalf("On: %v", err)
	}
	tail := agentsTestScriptTail(t, `{"type":"user"}`)

	req, err := http.NewRequest(http.MethodGet, remoteTestURL(port, "/api/agents/tab-a/stream"), nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set(accessHeader, token)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("open stream: %v", err)
	}
	defer resp.Body.Close()
	br := bufio.NewReader(resp.Body)
	if ev, err := handlerReadEvent(br); err != nil || ev.name != "agent" {
		t.Fatalf("first event = %+v (err %v), want agent", ev, err)
	}

	start := time.Now()
	if _, err := Off(); err != nil {
		t.Fatalf("Off: %v", err)
	}
	if took := time.Since(start); took >= remoteShutdownTimeout {
		t.Errorf("Off took %v with a stream open, want under %v", took, remoteShutdownTimeout)
	}
	for {
		ev, err := handlerReadEvent(br)
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			t.Fatalf("reading the stream after Off: %v", err)
		}
		if ev.name == "ended" {
			t.Errorf("turning off must close the stream without an ended event, got %+v", ev)
		}
	}
	agentsTestRecv(t, tail.exited, "tail exit")
}
