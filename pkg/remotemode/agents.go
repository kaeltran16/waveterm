// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package remotemode

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/agentsessions"
	"github.com/wavetermdev/waveterm/pkg/blockcontroller"
	"github.com/wavetermdev/waveterm/pkg/orchestrate"
)

// PhoneAgent is one live agent as the phone page draws it.
type PhoneAgent struct {
	Tab        string           `json:"tab"`
	Name       string           `json:"name"`
	Project    string           `json:"project"`
	Runtime    string           `json:"runtime"` // claude | pi
	State      string           `json:"state"`   // Phone* constants
	Since      int64            `json:"since"`   // unix ms, when it entered State
	Line       string           `json:"line"`
	Lead       bool             `json:"lead,omitempty"` // an orchestrator run's lead
	Initiative *PhoneInitiative `json:"initiative,omitempty"`
	Parent     string           `json:"parent,omitempty"` // the tab the list nests it under
	// Permission is the prompt the phone can answer. A PhonePermission agent without one is answered at the desk
	Permission *PermissionAsk `json:"permission,omitempty"`
	// ORef is the agent's terminal block, which its questions are raised on
	ORef string `json:"-"`
}

// PhoneInitiative is the initiative an agent conducts.
type PhoneInitiative struct {
	Id    string `json:"id"`
	Title string `json:"title"`
}

// PermissionAsk is a permission prompt as the phone shows it. Text is the command, the plan, a tool's arguments, or
// only the path for an edit, which keeps file contents off the phone.
type PermissionAsk struct {
	Id   string `json:"id"`
	Kind string `json:"kind"` // permission* constants
	Tool string `json:"tool"`
	Text string `json:"text"`
}

const (
	permissionCommand = "command"
	permissionEdit    = "edit"
	permissionPlan    = "plan"
	permissionTool    = "tool"
)

var permissionKinds = map[string]string{
	"Bash": permissionCommand, "PowerShell": permissionCommand,
	"Edit": permissionEdit, "Write": permissionEdit, "MultiEdit": permissionEdit, "NotebookEdit": permissionEdit,
	"ExitPlanMode": permissionPlan,
}

// AgentAction is what the phone asks of an agent. PermId names the prompt an approve or a deny answers.
type AgentAction struct {
	Kind   string // Action* constants
	Text   string
	PermId string
}

const (
	ActionSend    = "send"
	ActionStop    = "stop"
	ActionApprove = "approve"
	ActionDeny    = "deny"
)

// ErrWrongState is an action the agent does not take as it is now. It is wrapped with why, and the phone shows the whole.
var ErrWrongState = errors.New("the agent moved on")

// StreamSink receives a stream's events; it must be safe for concurrent use, since the transcript tail
// and the state poll send from their own goroutines.
type StreamSink interface {
	Agent(PhoneAgent) error
	// Lines sends transcript lines. cut says they are a backlog that may not reach the transcript's start
	Lines(lines []string, cut bool) error
}

// the keystrokes typed into the agent's terminal
const (
	keyEsc        = "\x1b"
	keyEnter      = "\r"
	keyPasteStart = "\x1b[200~"
	keyPasteEnd   = "\x1b[201~"
)

const (
	lineAsking       = "Asking a question"
	lineAnswerAtDesk = "Wants approval · answer it at the desk"
)

// package vars so tests can record the keystrokes, script the process read and shorten the poll
var (
	remoteSendInput   = blockcontroller.SendInput
	remoteRunsProgram = orchestrate.BlockRunsProgram
	remoteStreamPoll  = 2 * time.Second
)

// the actions each phone state takes
var actionStates = map[string][]string{
	ActionSend:    {PhoneIdle, PhoneWorking},
	ActionStop:    {PhoneWorking},
	ActionApprove: {PhonePermission},
	ActionDeny:    {PhonePermission},
}

func phoneAgent(a Agent) PhoneAgent {
	st := statusOf(a)
	pa := PhoneAgent{
		Tab:        a.TabId,
		Name:       a.Name,
		Project:    a.Project,
		Runtime:    a.Harness,
		State:      st.state,
		Since:      st.since,
		Lead:       a.Lead,
		Initiative: a.Initiative,
		Parent:     a.Parent,
		ORef:       blockORef(a),
	}
	if st.request != nil {
		pa.Permission = permissionAsk(*st.request, a.Status.Cwd)
	}
	pa.Line = phoneLine(a, pa)
	return pa
}

func permissionAsk(p agentask.PendingPermission, cwd string) *PermissionAsk {
	var in struct {
		Command      string `json:"command"`
		FilePath     string `json:"file_path"`
		NotebookPath string `json:"notebook_path"`
		Plan         string `json:"plan"`
	}
	// input that does not parse leaves the text empty; the tool's name still shows
	json.Unmarshal([]byte(p.ToolInput), &in)
	ask := &PermissionAsk{Id: p.PermId, Kind: permissionKinds[p.ToolName], Tool: p.ToolName}
	switch ask.Kind {
	case permissionCommand:
		ask.Text = in.Command
	case permissionEdit:
		ask.Text = relativeTo(cwd, cmp.Or(in.FilePath, in.NotebookPath))
	case permissionPlan:
		ask.Text = in.Plan
	default:
		ask.Kind, ask.Text = permissionTool, p.ToolInput
	}
	return ask
}

// relativeTo is path under dir with forward slashes, or path as it is outside it. Windows paths differ in case.
func relativeTo(dir, path string) string {
	base := strings.TrimRight(strings.ReplaceAll(dir, "\\", "/"), "/") + "/"
	p := strings.ReplaceAll(path, "\\", "/")
	if dir != "" && len(p) > len(base) && strings.EqualFold(p[:len(base)], base) {
		return p[len(base):]
	}
	return path
}

func phoneLine(a Agent, pa PhoneAgent) string {
	switch pa.State {
	case PhoneWorking:
		return capitalize(a.Status.Detail)
	case PhonePermission:
		if pa.Permission == nil {
			return lineAnswerAtDesk
		}
		switch pa.Permission.Kind {
		case permissionCommand:
			return "Wants to run: " + pa.Permission.Text
		case permissionEdit:
			return "Wants to edit: " + pa.Permission.Text
		case permissionPlan:
			return "Wants its plan approved"
		}
		return "Wants to use " + pa.Permission.Tool
	case PhoneAsking:
		return lineAsking
	}
	if a.TranscriptPath == "" {
		return ""
	}
	answer, _ := agentsessions.LastAnswer(a.TranscriptPath, a.Harness)
	for line := range strings.Lines(answer) {
		if line = strings.TrimSpace(line); line != "" {
			return line
		}
	}
	return ""
}

func capitalize(s string) string {
	r, n := utf8.DecodeRuneInString(s)
	if n == 0 {
		return s
	}
	return string(unicode.ToUpper(r)) + s[n:]
}

func remoteAgents(ctx context.Context) ([]PhoneAgent, error) {
	live, err := listLive(ctx)
	if err != nil {
		return nil, err
	}
	out := make([]PhoneAgent, len(live))
	for i, l := range live {
		out[i] = phoneAgent(l.agent)
	}
	return out, nil
}

// remoteAct checks the agent again at request time, so a press made stale by the desk, or on an agent that exited to
// its shell, is refused before anything is typed.
func remoteAct(ctx context.Context, tab string, act AgentAction) error {
	live, err := lookupLive(ctx, tab)
	if err != nil {
		return err
	}
	allowed, ok := actionStates[act.Kind]
	if !ok {
		return fmt.Errorf("unknown action %q", act.Kind)
	}
	a := live.agent
	st := statusOf(a)
	if !slices.Contains(allowed, st.state) {
		return fmt.Errorf("%w: it is %s now", ErrWrongState, st.state)
	}
	if live.awaySince != 0 {
		return fmt.Errorf("%w: it is not answering Arc right now", ErrWrongState)
	}
	if a.Harness == harnessPi && !remoteRunsProgram(a.BlockId) {
		return fmt.Errorf("%w: it has exited to its shell", ErrWrongState)
	}
	switch act.Kind {
	case ActionSend:
		return typeMessage(a.BlockId, act.Text)
	case ActionStop:
		return typeKeys(a.BlockId, keyEsc)
	}
	return answerPermission(a, st.request, act)
}

// answerPermission answers the request the phone shows, and only that one.
func answerPermission(a Agent, request *agentask.PendingPermission, act AgentAction) error {
	if request == nil {
		return fmt.Errorf("%w: answer this one at the desk", ErrWrongState)
	}
	choice := request.AllowOnceChoice()
	if act.Kind == ActionDeny {
		choice = request.RejectChoice()
	}
	err := agentask.DeliverPermission(blockORef(a), act.PermId, choice)
	switch {
	case errors.Is(err, agentask.ErrNoPendingPermission):
		return fmt.Errorf("%w: that prompt was already answered", ErrWrongState)
	case errors.Is(err, agentask.ErrPermissionQueued):
		return fmt.Errorf("%w: answer this one at the desk", ErrWrongState)
	case err != nil || act.Text == "":
		return err
	}
	time.Sleep(agentask.KeystrokeDelay)
	return typeMessage(a.BlockId, act.Text)
}

// typeMessage pastes the text bracketed, so a multi-line message stays one message, then submits it.
func typeMessage(blockId, text string) error {
	if err := typeKeys(blockId, keyPasteStart+text+keyPasteEnd); err != nil {
		return err
	}
	time.Sleep(agentask.KeystrokeDelay)
	return typeKeys(blockId, keyEnter)
}

func typeKeys(blockId, keys string) error {
	if err := remoteSendInput(blockId, &blockcontroller.BlockInputUnion{InputData: []byte(keys)}); err != nil {
		return fmt.Errorf("type into the agent's terminal: %w", err)
	}
	return nil
}

// streamKey is what a PhoneAgent is built from, so the poll re-reads the last answer only when a new
// status report arrived rather than on every tick.
type streamKey struct {
	name, project, state, detail, path, permid string
	since, ts                                  int64
	lead                                       bool
	initiative                                 PhoneInitiative
}

func streamKeyOf(a Agent) streamKey {
	st := statusOf(a)
	key := streamKey{
		name: a.Name, project: a.Project, state: st.state, detail: a.Status.Detail, path: a.TranscriptPath,
		since: st.since, ts: a.Status.Ts, lead: a.Lead,
	}
	if st.request != nil {
		key.permid = st.request.PermId
	}
	if a.Initiative != nil {
		key.initiative = *a.Initiative
	}
	return key
}

// remoteStream sends the agent, then its transcript backlog and appends beside a state poll that sends the
// agent on each change. It returns ErrExited when the agent is gone, and nil when ctx ends or the agent moves to
// a new session's transcript; it never returns while the tail is still running. A tail that ends on its own
// leaves the stream open.
func remoteStream(ctx context.Context, tab string, sink StreamSink) error {
	live, err := lookupLive(ctx, tab)
	if err != nil {
		return err
	}
	a := live.agent
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	key := streamKeyOf(a)
	if err := sink.Agent(phoneAgent(a)); err != nil {
		return err
	}
	tailDone := make(chan error, 1)
	tailing := false
	// the path the stream tails, once: one that ended is not started again, since it would end the same way
	tailed := ""
	defer func() {
		if tailing {
			cancel()
			<-tailDone
		}
	}()
	poll := time.NewTicker(remoteStreamPoll)
	defer poll.Stop()
	for {
		// a path that appears later (a session not yet written) starts the tail then
		if tailed == "" && a.TranscriptPath != "" && TranscriptHook != nil {
			tailing = true
			tailed = a.TranscriptPath
			path := tailed
			backlog := true
			// the backlog asks one line past the tail: the extra line only proves the file holds earlier lines
			send := func(lines []string) error {
				cut := backlog && len(lines) > transcriptTailLines
				if cut {
					lines = lines[len(lines)-transcriptTailLines:]
				}
				backlog = false
				return sink.Lines(lines, cut)
			}
			go func() { tailDone <- TranscriptHook(ctx, path, transcriptTailLines+1, send) }()
		}
		select {
		case <-ctx.Done():
			return nil
		case err := <-tailDone:
			tailing = false
			if ctx.Err() != nil {
				return nil
			}
			// an unreadable transcript ends its tail at once. Ending the stream for it made the phone reconnect,
			// over and over; the agent's state still streams, and the transcript reads as one empty snapshot
			if err != nil {
				log.Printf("remote mode: tail the transcript of tab %s: %v\n", tab, err)
			}
			if err := sink.Lines(nil, false); err != nil {
				return err
			}
		case <-poll.C:
			next, err := lookupLive(ctx, tab)
			if errors.Is(err, ErrExited) {
				return err
			}
			if ctx.Err() != nil {
				return nil
			}
			if err != nil {
				log.Printf("remote mode: stream of tab %s: %v\n", tab, err)
				continue
			}
			a = next.agent
			if k := streamKeyOf(a); k != key {
				key = k
				if err := sink.Agent(phoneAgent(a)); err != nil {
					return err
				}
			}
			// a new session's transcript: the phone drops a stream's lines only on reconnect, whose backlog
			// replaces them, so end without a reason rather than append the new file under the old one
			if tailed != "" && a.TranscriptPath != "" && a.TranscriptPath != tailed {
				return nil
			}
		}
	}
}
