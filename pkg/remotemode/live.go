// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0

package remotemode

import (
	"context"
	"errors"
	"fmt"
	"log"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/wavetermdev/waveterm/pkg/agentask"
	"github.com/wavetermdev/waveterm/pkg/baseds"
	"github.com/wavetermdev/waveterm/pkg/util/utilfn"
	"github.com/wavetermdev/waveterm/pkg/waveobj"
	"github.com/wavetermdev/waveterm/pkg/wps"
)

// Agent is one roster agent as the phone sees it. Status is the hook's raw status, since the roster's
// own state folds waiting into idle.
type Agent struct {
	TabId, BlockId, Name, Project, Harness, TranscriptPath string
	Status                                                 baseds.AgentStatusData
	OpenAsk                                                bool
	HasStream                                              bool // the arc mod's control stream is open (claude's liveness)
	RunWorker                                              bool
	Stopped                                                bool             // a worker whose process has stopped, which the roster keeps
	Lead                                                   bool             // an orchestrator run's lead
	Initiative                                             *PhoneInitiative // the one it conducts
	// Parent is the tab it nests under: a worker's parent, or the conductor of the initiative whose run it leads
	Parent string
}

// The hooks are set by wshserver, which owns the roster, the transcript tailer and the initiatives' actions and
// imports this package. A nil AgentsHook means no agents.
var (
	AgentsHook     func(ctx context.Context) ([]Agent, error)
	TranscriptHook func(ctx context.Context, path string, tailLines int, send func(lines []string) error) error
	InitiativeHook func(ctx context.Context, effortOID, action string) error
)

// the phone's states: the hook's waiting split into a permission prompt and any other input
const (
	PhoneWorking    = "working"
	PhoneIdle       = "idle"
	PhonePermission = "permission"
	PhoneInput      = "input"
	PhoneAsking     = "asking"
)

const (
	harnessClaude = "claude"
	harnessPi     = "pi"

	// Claude Code's notification_type for a tool permission menu
	notificationPermissionPrompt = "permission_prompt"
	// claude raises a permission request for its question dialog too, where Yes would pick the first answer
	toolAskQuestion = "AskUserQuestion"

	// how many of a transcript's last lines a chat opens with
	transcriptTailLines = 200
)

// liveAwayGraceMs is how long an agent may fail the check before it is off the phone. A live claude session was once
// dropped on a single failed check and was eligible again moments later. A var so tests can drop one at once.
var liveAwayGraceMs int64 = 15_000

// ErrExited is a tab with no live agent the phone can drive.
var ErrExited = errors.New("the agent exited")

// liveAgent is an agent as last seen eligible, when that was, and since when it has failed the check (0 while it passes).
type liveAgent struct {
	agent     Agent
	seen      int64
	awaySince int64
}

// statusEntry is the state an agent's reports are in, when it began, and the latest report's time.
type statusEntry struct {
	state     string
	since, ts int64
}

var (
	// liveMu guards both maps, and is never held across a hook call
	liveMu       sync.Mutex
	liveByTab    = map[string]*liveAgent{}
	statusByORef = map[string]statusEntry{}

	liveNow = func() int64 { return time.Now().UnixMilli() }
)

// eligible is the one rule for what the phone can drive: a live claude or pi session in a terminal that is not a run
// worker's. A killed pi still passes, so a press also asks remoteRunsProgram.
func eligible(a Agent) error {
	switch {
	case a.RunWorker:
		return errors.New("it is a run worker")
	case a.BlockId == "":
		return errors.New("it has no terminal to type into")
	case a.Harness != harnessClaude && a.Harness != harnessPi:
		return fmt.Errorf("it runs %q, and only claude and pi agents can be driven", a.Harness)
	case a.Stopped:
		return errors.New("its process has stopped")
	case a.Harness == harnessClaude && !a.HasStream, a.Status.Ended:
		return errors.New("it has exited to its shell")
	}
	return nil
}

// NoteStatus keeps when each agent entered its state, which its latest report alone does not say: claude repeats an
// idle, and a working agent reports every tool call. It is a wps listener, so reports can arrive out of order.
func NoteStatus(ev wps.WaveEvent) {
	var d baseds.AgentStatusData
	if utilfn.ReUnmarshal(&d, ev.Data) != nil || d.State == "" || d.ORef == "" {
		return
	}
	state, answer := hookState(d), agentask.GlobalPermissions.LastAnswer(d.ORef)
	liveMu.Lock()
	defer liveMu.Unlock()
	e := statusByORef[d.ORef]
	if d.Ts < e.ts {
		return
	}
	switch {
	case answer.Ts > e.ts && answer.Ts <= d.Ts && answeredState(answer) == state:
		// the prompt's answer began this state, which the agent reports only once the call ends
		e.since = answer.Ts
	case state != e.state:
		e.since = d.Ts
	}
	e.state, e.ts = state, d.Ts
	statusByORef[d.ORef] = e
}

// hookState is the state a status report alone gives.
func hookState(d baseds.AgentStatusData) string {
	switch d.State {
	case baseds.AgentState_Asking:
		return PhoneAsking
	case baseds.AgentState_Waiting:
		if d.Hook == baseds.AgentHook_Notification && d.NotificationType == notificationPermissionPrompt {
			return PhonePermission
		}
		return PhoneInput
	case baseds.AgentState_Working:
		return PhoneWorking
	default:
		return PhoneIdle
	}
}

// answeredState is the state an answered permission prompt leaves the agent in: a rejection ends its turn.
func answeredState(answer agentask.PermissionAnswer) string {
	if answer.Rejected {
		return PhoneIdle
	}
	return PhoneWorking
}

// phoneStatus is an agent's state on the phone and when it began. request is the one permission request the phone can
// answer, nil when none is recorded or several are, which only the desk's terminal tells apart.
type phoneStatus struct {
	state   string
	since   int64
	request *agentask.PendingPermission
}

func statusOf(a Agent) phoneStatus {
	oref := blockORef(a)
	if a.OpenAsk {
		if ask, ok := agentask.GlobalRegistry.Get(oref); ok {
			return phoneStatus{state: PhoneAsking, since: ask.Ts}
		}
		return phoneStatus{state: PhoneAsking, since: a.Status.Ts}
	}
	// a recorded request is on screen whatever the status says: a subagent's waits while other tools report working
	if queue := agentask.GlobalPermissions.List(oref); len(queue) > 0 && queue[0].ToolName != toolAskQuestion {
		st := phoneStatus{state: PhonePermission, since: queue[0].Ts}
		if len(queue) == 1 {
			st.request = &queue[0]
		}
		return st
	}
	if answer := agentask.GlobalPermissions.LastAnswer(oref); answer.Ts > 0 && answer.Ts >= a.Status.Ts {
		return phoneStatus{state: answeredState(answer), since: answer.Ts}
	}
	st := phoneStatus{state: hookState(a.Status), since: a.Status.Ts}
	liveMu.Lock()
	defer liveMu.Unlock()
	if e := statusByORef[a.Status.ORef]; e.state == st.state && e.since > 0 {
		st.since = e.since
	}
	return st
}

func blockORef(a Agent) string {
	return waveobj.MakeORef(waveobj.OType_Block, a.BlockId).String()
}

// listLive reads the roster and gives every agent the phone can drive, sorted by tab id. One failing the check stays
// listed as last seen for liveAwayGraceMs.
func listLive(ctx context.Context) ([]liveAgent, error) {
	var agents []Agent
	if AgentsHook != nil {
		var err error
		if agents, err = AgentsHook(ctx); err != nil {
			return nil, fmt.Errorf("read the agent roster: %w", err)
		}
	}
	now := liveNow()
	failed := map[string]string{}
	liveMu.Lock()
	defer liveMu.Unlock()
	for tab := range liveByTab {
		failed[tab] = "its tab left the agent roster"
	}
	for _, a := range agents {
		if err := eligible(a); err != nil {
			failed[a.TabId] = err.Error()
			continue
		}
		delete(failed, a.TabId)
		if l := liveByTab[a.TabId]; l != nil && l.awaySince != 0 {
			log.Printf("remote mode: the agent in tab %s is back after %dms\n", a.TabId, now-l.awaySince)
		}
		liveByTab[a.TabId] = &liveAgent{agent: a, seen: now}
	}
	var live []liveAgent
	for tab, l := range liveByTab {
		if why := failed[tab]; why != "" && !l.away(why, now) {
			delete(liveByTab, tab)
			continue
		}
		live = append(live, *l)
	}
	slices.SortFunc(live, func(x, y liveAgent) int { return strings.Compare(x.agent.TabId, y.agent.TabId) })
	return live, nil
}

// away notes a failed check and reports whether the agent is still in its grace. One nobody has looked at for longer
// than the grace gets none: it may have exited hours ago.
func (l *liveAgent) away(why string, now int64) bool {
	since := l.awaySince
	if since == 0 {
		l.awaySince, since = now, l.seen
		log.Printf("remote mode: the agent in tab %s failed its check: %s\n", l.agent.TabId, why)
	}
	return now-since < liveAwayGraceMs
}

// lookupLive gives tab's live agent, or ErrExited.
func lookupLive(ctx context.Context, tab string) (liveAgent, error) {
	live, err := listLive(ctx)
	if err != nil {
		return liveAgent{}, err
	}
	for _, l := range live {
		if l.agent.TabId == tab {
			return l, nil
		}
	}
	return liveAgent{}, ErrExited
}

// liveReset forgets every agent and status; tests only.
func liveReset() {
	liveMu.Lock()
	defer liveMu.Unlock()
	liveByTab = map[string]*liveAgent{}
	statusByORef = map[string]statusEntry{}
}
